import { ProjectionSelection, activeProjectionSelection, lyricsHidden } from '../projection/projection-state';
import { parseLyrics } from '../catalogue/catalogue-model';
import {
  projectionSlides,
  projectionOptions,
  ProjectionOptions,
  DEFAULT_PROJECTION,
} from '../projection/projection-model';
import { Injectable } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';

import {
  CurrentSongState,
  MessageService,
  MessageType,
  RecipientRole,
  Song,
  SongStep,
} from './message.service';
import { serverNow } from './server-clock';

export const MUSICAL_KEYS = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'Bb',
  'B',
] as const;

export interface SetlistSong extends Song {
  // Identifies this particular occurrence of a song.
  entryId: string;

  plannedKey: string;
  liveKey: string;
}

export interface SetlistSection {
  id: string;
  name: string;
  purpose?: 'normal' | 'minister';
  songs: SetlistSong[];
}

export interface Setlist {
  id: string;
  name: string;
  date: Date;
  sections: SetlistSection[];

  // Flattened section songs, in their playing order.
  songs: SetlistSong[];

  lastUpdated?: number;
}

export interface SectionTemplate {
  id: string;
  name: string;
  sections: { name: string; purpose: 'normal' | 'minister' }[];
}
export interface InvitationState {
  stage: 'waiting' | 'prepare' | 'come';
  hold: boolean;
  resolved: boolean;
}
export interface LiveServiceSnapshot {
  desk?: import('../projection/bible').Desk;
  projectionHidden?: boolean;
  projectionOptions?: ProjectionOptions;
  projectionSelection?: ProjectionSelection | null;
  setlist: Setlist;
  current: CurrentSongState;
  nextOverride: string | null;
  endingAt: number | null;
  ended: boolean;
  activeEntryId?: string | null;
  appliedSteps?: string[];
  suspended?: {
    setlist: Setlist;
    activeEntryId: string | null;
    nextOverride: string | null;
    appliedSteps: string[];
    current: CurrentSongState;
  } | null;
}

export interface ProjectionPreview {
  setlist: Setlist;
  sharedAt: number;
}

@Injectable({
  providedIn: 'root',
})
export class SongService {
  private desk?: import('../projection/bible').Desk;
  private projectionHidden = false;
  readonly projectionSelection$ = new BehaviorSubject<ProjectionSelection | null>(null);
  readonly projectionOptions$ = new BehaviorSubject<ProjectionOptions>({
    ...DEFAULT_PROJECTION,
  });
  private readonly setlistsSubject = new BehaviorSubject<
    Record<string, Setlist>
  >({});

  private readonly activeSetlistIdSubject = new BehaviorSubject<string | null>(
    null,
  );

  private readonly activeSetlistSubject = new BehaviorSubject<Setlist>(
    this.emptySetlist(),
  );

  private readonly broadcastSetlistIdSubject = new BehaviorSubject<
    string | null
  >(null);

  private readonly broadcastSetlistSubject = new BehaviorSubject<Setlist>(
    this.emptySetlist(),
  );

  // Subjects deliberately have no initial value.
  // Opening a screen must not publish empty defaults to Firebase.
  private readonly setlistsLocalSubject = new Subject<
    Record<string, Setlist>
  >();

  private readonly activeSetlistLocalSubject = new Subject<string | null>();

  private readonly broadcastSetlistLocalSubject = new Subject<string | null>();

  readonly liveLocal$ = new Subject<void>();
  readonly songStarted$ = new Subject<Song>();

  readonly endingAt$ = new BehaviorSubject<number | null>(null);

  readonly ended$ = new BehaviorSubject<boolean>(false);

  readonly setlists$ = this.setlistsSubject.asObservable();

  readonly activeSetlistId$ = this.activeSetlistIdSubject.asObservable();

  readonly broadcastSetlistId$ = this.broadcastSetlistIdSubject.asObservable();

  readonly setlist$ = this.activeSetlistSubject.asObservable();

  readonly broadcastSetlist$ = this.broadcastSetlistSubject.asObservable();

  readonly setlistsLocal$ = this.setlistsLocalSubject.asObservable();

  // Retained while we replace the existing Firebase transport.
  readonly activeSetlistLocal$ = this.activeSetlistLocalSubject.asObservable();

  readonly broadcastSetlistLocal$ =
    this.broadcastSetlistLocalSubject.asObservable();

  private readonly projectionPreviewSubject =
    new BehaviorSubject<ProjectionPreview | null>(null);

  private readonly projectionPreviewLocalSubject =
    new Subject<ProjectionPreview | null>();

  readonly projectionPreview$ = this.projectionPreviewSubject.asObservable();

  readonly projectionPreviewLocal$ =
    this.projectionPreviewLocalSubject.asObservable();

  readonly templates$ = new BehaviorSubject<Record<string, SectionTemplate>>(
    {},
  );
  readonly templatesLocal$ = new Subject<{
    id: string;
    value: SectionTemplate | null;
  }>();
  readonly invitation$ = new BehaviorSubject<InvitationState>({
    stage: 'waiting',
    hold: false,
    resolved: false,
  });
  readonly invitationLocal$ = new Subject<Partial<InvitationState>>();
  activeEntryId: string | null = null;
  appliedSteps: string[] = [];
  suspended: LiveServiceSnapshot['suspended'] = null;
  nextOverride: string | null = null;

  constructor(private messageService: MessageService) {
    this.messageService.currentSongLocal$.subscribe(() => {
      const selection = this.projectionSelection$.value;
      if (selection && (selection.basePlaybackId !== (this.currentState().playbackId || null) || this.currentState().isPrayer))
        this.projectionSelection$.next(null);
      this.liveLocal$.next();
    });
  }

  // --------------------------------------------------
  // State exchanged with Firebase
  // --------------------------------------------------

  snapshot(): LiveServiceSnapshot {
    return {
      desk: this.desk,
      projectionHidden: this.projectionHidden,
      projectionOptions: this.projectionOptions$.value,
      projectionSelection: this.projectionSelection$.value,
      setlist: this.broadcastSetlistSubject.value,
      current: this.currentState(),
      nextOverride: this.nextOverride,
      endingAt: this.endingAt$.value,
      ended: this.ended$.value,
      activeEntryId: this.activeEntryId,
      appliedSteps: [...this.appliedSteps],
      suspended: this.suspended ?? null,
    };
  }

  ingestLive(value: LiveServiceSnapshot | null): void {
    this.desk = value?.desk;
    this.projectionHidden = value ? lyricsHidden(value) : false;
    this.projectionOptions$.next(projectionOptions(value?.projectionOptions));
    this.projectionSelection$.next(value ? activeProjectionSelection(value) : null);
    const setlist = value?.setlist
      ? this.normalize(value.setlist)
      : this.emptySetlist();

    this.activeEntryId =
      value?.activeEntryId ??
      (value?.current?.song as SetlistSong | null)?.entryId ??
      null;
    this.appliedSteps = value?.appliedSteps ?? [];
    this.suspended = value?.suspended
      ? { ...value.suspended, setlist: this.normalize(value.suspended.setlist) }
      : null;
    this.nextOverride = value?.nextOverride ?? null;

    this.broadcastSetlistIdSubject.next(setlist.id || null);
    this.broadcastSetlistSubject.next(setlist);

    this.endingAt$.next(value?.endingAt ?? null);
    this.ended$.next(value?.ended ?? false);

    this.messageService.setCurrentSongStateFromRemote(
      value?.current ?? {
        song: null,
        currentKey: '',
        tempo: 0,
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: '',
      },
    );
  }

  get setlists(): Record<string, Setlist> {
    return this.setlistsSubject.value;
  }

  setSetlistsFromRemote(remoteMap: Record<string, Setlist>): void {
    const normalized: Record<string, Setlist> = {};

    Object.entries(remoteMap || {}).forEach(([id, value]) => {
      normalized[id] = this.normalize(value);
    });

    this.setlistsSubject.next(normalized);
    this.recomputeActiveSetlist();
  }

  setActiveSetlistFromRemote(id: string | null): void {
    this.setActiveSetlist(id, true);
  }

  setBroadcastSetlistFromRemote(id: string | null): void {
    this.setBroadcastSetlist(id, true);
  }

  shareSetlistWithProjection(setlistId: string): boolean {
    const saved = this.setlistsSubject.value[setlistId];

    if (!saved?.songs.length) {
      return false;
    }

    // A separate snapshot: later draft edits must not leak into it.
    const preview: ProjectionPreview = {
      setlist: this.normalize(structuredClone(saved)),
      sharedAt: Date.now(),
    };

    this.projectionPreviewSubject.next(preview);
    this.projectionPreviewLocalSubject.next(preview);

    this.messageService.sendMessage({
      type: MessageType.SERVICE_COORDINATION,
      content: {
        text: `Setlist shared for preparation: ${saved.name}`,
      },
      sender: RecipientRole.SONG_LEADER,
      recipients: [RecipientRole.PROJECTION_TEAM],
    });

    return true;
  }

  clearProjectionPreview(): void {
    this.projectionPreviewSubject.next(null);
    this.projectionPreviewLocalSubject.next(null);
  }

  ingestProjectionPreview(value: ProjectionPreview | null): void {
    if (!value?.setlist?.id) {
      this.projectionPreviewSubject.next(null);
      return;
    }

    // Remote updates only update local state.
    // They must not emit another outgoing Firebase write.
    this.projectionPreviewSubject.next({
      setlist: this.normalize(value.setlist),
      sharedAt: value.sharedAt,
    });
  }

  // --------------------------------------------------
  // Setlist management
  // --------------------------------------------------

  createSetlist(input: { name: string; date?: Date }): string {
    const id = this.generateId('setlist');

    const setlist = this.normalize({
      id,
      name: input.name.trim(),
      date: input.date ?? new Date(),
      sections: [],
      songs: [],
      lastUpdated: Date.now(),
    });

    this.commit({
      ...this.setlistsSubject.value,
      [id]: setlist,
    });

    this.setActiveSetlist(id);

    return id;
  }

  updateSetlist(
    id: string,
    patch: Partial<Pick<Setlist, 'name' | 'date' | 'sections'>>,
  ): void {
    const current = this.setlistsSubject.value[id];

    if (!current) {
      return;
    }

    const updated = this.normalize({
      ...current,
      ...patch,
      lastUpdated: Date.now(),
    });

    this.commit({
      ...this.setlistsSubject.value,
      [id]: updated,
    });
  }

  deleteSetlist(id: string): void {
    const map = { ...this.setlistsSubject.value };

    delete map[id];
    this.commit(map);
    if (this.suspended?.setlist.id === id) {
      this.suspended = null;
      this.liveLocal$.next();
    }

    if (this.activeSetlistIdSubject.value === id) {
      this.setActiveSetlist(null);
    }

    if (this.broadcastSetlistIdSubject.value === id) {
      this.setBroadcastSetlist(null);
    }

    if (this.projectionPreviewSubject.value?.setlist.id === id) {
      this.clearProjectionPreview();
    }
  }

  setActiveSetlist(id: string | null, silent = false): void {
    this.activeSetlistIdSubject.next(id);
    this.recomputeActiveSetlist();

    if (!silent) {
      this.activeSetlistLocalSubject.next(id);
    }
  }

  // --------------------------------------------------
  // Broadcasting and applying structural edits
  // --------------------------------------------------

  setBroadcastSetlist(id: string | null, silent = false): void {
    const draft = id ? this.setlistsSubject.value[id] : null;

    // An empty setlist cannot be broadcast.
    if (id && !draft?.songs.length) {
      return;
    }

    const previous = this.broadcastSetlistSubject.value;

    const applyingLiveChanges = !!id && previous.id === id;

    const existingLiveKeys = new Map(
      previous.songs.map((song) => [song.entryId, song.liveKey]),
    );

    // Clone the draft so later edits cannot leak into the broadcast.
    const next = draft
      ? this.normalize(structuredClone(draft))
      : this.emptySetlist();

    if (applyingLiveChanges) {
      next.sections.forEach((section) => {
        section.songs.forEach((song) => {
          // Preserve live keys when applying structural changes.
          const liveKey = existingLiveKeys.get(song.entryId);

          if (liveKey !== undefined) {
            song.liveKey = liveKey;
          }

          song.keys = [song.liveKey];
        });
      });
    }

    if (!applyingLiveChanges) {
      this.nextOverride = null;
      this.activeEntryId = null;
      this.appliedSteps = [];
      if (id) {
        this.suspended = null;
        if (!silent) this.resetInvitation();
      }
    }

    if (
      this.nextOverride &&
      !next.songs.some((song) => song.entryId === this.nextOverride)
    ) {
      this.nextOverride = null;
    }

    this.broadcastSetlistIdSubject.next(id);
    this.broadcastSetlistSubject.next(next);

    this.ended$.next(false);
    this.endingAt$.next(null);

    if (silent) {
      return;
    }

    const currentId =
      this.activeEntryId ??
      (this.currentState().song as SetlistSong | null)?.entryId;

    const retainedCurrentSong = applyingLiveChanges
      ? next.songs.find((song) => song.entryId === currentId)
      : null;

    if (next.songs.length) {
      // New broadcast: start at the first song.
      // Applying edits: retain the current entry if it still exists.
      this.selectEntry(
        retainedCurrentSong?.entryId ?? next.songs[0].entryId,
        false,
      );
    } else {
      // Switch to ad-hoc mode, retaining the current key.
      this.messageService.updateCurrentSong({
        song: null,
        playbackId: null,
        projection: null,
        currentSection: '',
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: '',
      });
    }

    this.liveLocal$.next();
  }

  // --------------------------------------------------
  // Sections
  // --------------------------------------------------

  addSection(setlistId: string, name: string): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist || !name.trim()) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: [
        ...setlist.sections,
        {
          id: this.generateId('section'),
          name: name.trim(),
          songs: [],
        },
      ],
    });
  }

  renameSection(setlistId: string, sectionId: string, name: string): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist || !name.trim()) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) =>
        section.id === sectionId ? { ...section, name: name.trim() } : section,
      ),
    });
  }

  removeSection(setlistId: string, sectionId: string): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: setlist.sections.filter((section) => section.id !== sectionId),
    });
  }

  moveSection(setlistId: string, sectionId: string, direction: -1 | 1): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist) {
      return;
    }

    const sections = [...setlist.sections];
    const from = sections.findIndex((section) => section.id === sectionId);
    const to = from + direction;

    if (from < 0 || to < 0 || to >= sections.length) {
      return;
    }

    [sections[from], sections[to]] = [sections[to], sections[from]];

    this.updateSetlist(setlistId, { sections });
  }

  // --------------------------------------------------
  // Song entries
  // --------------------------------------------------

  addSong(
    setlistId: string,
    sectionId: string,
    input: {
      title: string;
      key: string;
      notes?: string;
      structure?: string[];
      catalogueSong?: Song;
    },
  ): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist || !input.title.trim()) {
      return;
    }

    const song: SetlistSong = {
      ...structuredClone(input.catalogueSong ?? {}),
      id: Date.now() + Math.floor(Math.random() * 1000),
      entryId: this.generateId('song'),
      title: input.title.trim(),
      keys: [input.key],
      plannedKey: input.key,
      liveKey: input.key,
      tempo: 0,
      notes: input.notes?.trim() || undefined,
      structure: input.structure ?? [],
    };

    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) =>
        section.id === sectionId
          ? {
              ...section,
              songs: [...section.songs, song],
            }
          : section,
      ),
    });
  }

  updateSong(
    setlistId: string,
    entryId: string,
    patch: Partial<
      Pick<
        SetlistSong,
        | 'lyrics'
        | 'arrangement'
        | 'title'
        | 'plannedKey'
        | 'liveKey'
        | 'notes'
        | 'structure'
        | 'steps'
        | 'kind'
      >
    >,
  ): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.map((song) =>
          song.entryId === entryId
            ? {
                ...song,
                ...patch,
                keys: [patch.liveKey ?? song.liveKey],
              }
            : song,
        ),
      })),
    });
  }

  removeSong(setlistId: string, entryId: string): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.filter((song) => song.entryId !== entryId),
      })),
    });
  }

  moveSong(
    setlistId: string,
    sectionId: string,
    entryId: string,
    direction: -1 | 1,
  ): void {
    const setlist = this.setlistsSubject.value[setlistId];

    if (!setlist) {
      return;
    }

    const sections = setlist.sections.map((section) => {
      if (section.id !== sectionId) {
        return section;
      }

      const songs = [...section.songs];
      const from = songs.findIndex((song) => song.entryId === entryId);
      const to = from + direction;

      if (from < 0 || to < 0 || to >= songs.length) {
        return section;
      }

      [songs[from], songs[to]] = [songs[to], songs[from]];

      return { ...section, songs };
    });

    this.updateSetlist(setlistId, { sections });
  }

  moveSongToSection(
    setlistId: string,
    entryId: string,
    targetId: string,
  ): void {
    const setlist = this.setlistsSubject.value[setlistId];

    const song = setlist?.songs.find((entry) => entry.entryId === entryId);

    if (!song || !setlist.sections.some((section) => section.id === targetId)) {
      return;
    }

    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: [
          ...section.songs.filter((entry) => entry.entryId !== entryId),
          ...(section.id === targetId ? [song] : []),
        ],
      })),
    });
  }

  // --------------------------------------------------
  // Current song and up next
  // --------------------------------------------------

  selectEntry(
  entryId: string,
  clearOverride = true,
  projectionPlaybackId?: string,
): void {
    const found = this.findEntry(this.broadcastSetlistSubject.value, entryId);

    if (!found) {
      return;
    }

    if (clearOverride) {
      this.nextOverride = null;
    }

    const changedEntry =
  this.activeEntryId !== entryId ||
  (
    !!projectionPlaybackId &&
    projectionPlaybackId !== this.currentState().playbackId
  );
    const retainStep =
      !changedEntry &&
      !!found.song.steps?.some(
        (step) => step.id === this.currentState().activeStepId,
      );
    this.activeEntryId = entryId;
    if (changedEntry) this.appliedSteps = [];
    const prayer = found.song.kind === 'prayer';
    const entries = this.broadcastSetlistSubject.value.songs;
    const accompanimentStart = this.nextOverride
      ? entries.findIndex((item) => item.entryId === this.nextOverride)
      : entries.findIndex((item) => item.entryId === entryId) + 1;
    const accompaniment = prayer
      ? (entries
          .slice(Math.max(0, accompanimentStart))
          .find((item) => item.kind !== 'prayer') ?? null)
      : found.song;
    const playbackId =
      projectionPlaybackId ||
      (
        changedEntry || !this.currentState().playbackId
          ? this.generateId('playback')
          : this.currentState().playbackId!
      );

    if (projectionPlaybackId || prayer) {
      // Projection explicitly advanced, or prayer must blank the output.
      this.projectionSelection$.next(null);
    } else if (changedEntry) {
      // A leader selection is prepared for projection to accept.
      this.holdOutputForLeaderSong(playbackId);
    }
    const key = accompaniment?.liveKey ?? this.currentState().currentKey;
    this.messageService.updateCurrentSong(
      {
        song: accompaniment,
        playbackId,
        projection:
          changedEntry || prayer
            ? null
            : (this.currentState().projection ?? null),
        currentKey: key,
        currentSection: found.section.name,
        isPlaying: true,
        isPrayer: prayer,
        activeStepId: retainStep
          ? (this.currentState().activeStepId ?? null)
          : null,
        stepInstruction: prayer
          ? (found.song.notes ?? '')
          : retainStep
            ? (this.currentState().stepInstruction ?? '')
            : '',
      },
      RecipientRole.SONG_LEADER,
      false,
    );
    if (accompaniment)
      this.songStarted$.next({ ...accompaniment, keys: [key] });
    if (prayer)
      this.announce(
        accompaniment
          ? `PRAYER · Play ${accompaniment.title} softly · KEY ${key}${found.song.notes ? ' · ' + found.song.notes : ''}`
          : `PRAYER · Play softly · KEY ${key}`,
      );
    else if (changedEntry)
      this.announce(
        `${found.song.title} · KEY ${key}${found.song.notes ? ' · ' + found.song.notes : ''}`,
      );
    if (found.section.purpose === 'minister') {
      const stage = this.invitation$.value.stage;
      if (stage !== 'come' && (!prayer || stage === 'waiting')) {
        this.setInvitationStage(prayer ? 'prepare' : 'come');
      }
    }
  }

  setNext(entryId: string | null): void {
    this.nextOverride = entryId;
    if (this.currentState().isPrayer && this.activeEntryId) {
      this.selectEntry(this.activeEntryId, false);
      return;
    }

    this.broadcastSetlistSubject.next(this.broadcastSetlistSubject.value);

    this.liveLocal$.next();
  }

  getNextSong(): SetlistSong | null {
    const songs = this.broadcastSetlistSubject.value.songs;

    if (this.nextOverride) {
      return songs.find((song) => song.entryId === this.nextOverride) ?? null;
    }

    const currentId =
      this.activeEntryId ??
      (this.currentState().song as SetlistSong | null)?.entryId;

    const currentIndex = songs.findIndex((song) => song.entryId === currentId);

    return songs[currentIndex + 1] ?? null;
  }

  nextEntry(): void {
    const next = this.getNextSong();

    if (next) {
      this.selectEntry(next.entryId);
    }
  }

  previousEntry(): void {
    const songs = this.broadcastSetlistSubject.value.songs;

    const currentId =
      this.activeEntryId ??
      (this.currentState().song as SetlistSong | null)?.entryId;

    const currentIndex = songs.findIndex((song) => song.entryId === currentId);

    const previous = songs[currentIndex - 1];

    if (previous) {
      this.selectEntry(previous.entryId);
    }
  }

  // --------------------------------------------------
  // Persistent key changes
  // --------------------------------------------------

  setDirectKey(
    key: string,
    sender: RecipientRole = RecipientRole.SONG_LEADER,
  ): void {
    this.rememberManualKeyOverride();
    this.ended$.next(false);

    const current = this.currentBroadcastEntry();

    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value!,
        current.song.entryId,
        { liveKey: key },
      );

      this.patchLiveSong(current.song.entryId, key);
    }

    const updatedSong: SetlistSong | null = current
      ? {
          ...current.song,
          liveKey: key,
          keys: [key],
        }
      : null;

    this.messageService.updateCurrentSong(
      {
        currentKey: key,
        ...(updatedSong ? { song: updatedSong } : {}),
      },
      sender,
    );
  }

  transposeCurrent(step: -1 | 1): void {
    const current = this.currentBroadcastEntry();
    const oldKey = this.currentState().currentKey;
    const newKey = this.transpose(oldKey, step);

    // For example, "?" cannot be transposed.
    if (!newKey) {
      return;
    }
    this.rememberManualKeyOverride();

    if (current) {
      const setlistId = this.broadcastSetlistIdSubject.value!;
      const section = current.section;

      const start = section.songs.findIndex(
        (song) => song.entryId === current.song.entryId,
      );

      const songs = [...section.songs];
      const changedKeys = new Map<string, string>();

      // Stop at the first different key.
      // This loop never leaves the current section.
      for (let index = start; index < songs.length; index++) {
        const song = songs[index];

        if (song.kind === 'prayer' || song.liveKey !== oldKey) {
          break;
        }

        songs[index] = {
          ...song,
          liveKey: newKey,
          keys: [newKey],
        };

        changedKeys.set(song.entryId, newKey);
      }

      // Merge only changed keys into the draft.
      // Pending title, notes, order and section edits are preserved.
      const draft = this.setlistsSubject.value[setlistId];

      if (draft) {
        this.updateSetlist(setlistId, {
          sections: draft.sections.map((draftSection) => ({
            ...draftSection,
            songs: draftSection.songs.map((song) => {
              const key = changedKeys.get(song.entryId);

              return key !== undefined
                ? {
                    ...song,
                    liveKey: key,
                    keys: [key],
                  }
                : song;
            }),
          })),
        });
      }

      const live = this.broadcastSetlistSubject.value;

      const sections = live.sections.map((liveSection) =>
        liveSection.id === section.id ? { ...liveSection, songs } : liveSection,
      );

      this.broadcastSetlistSubject.next(this.normalize({ ...live, sections }));
    }

    const updatedSong: SetlistSong | null = current
      ? {
          ...current.song,
          liveKey: newKey,
          keys: [newKey],
        }
      : null;

    this.messageService.updateCurrentSong({
      currentKey: newKey,
      ...(updatedSong ? { song: updatedSong } : {}),
    });
  }

  // --------------------------------------------------
  // Ending a service
  // --------------------------------------------------

  startEnding(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 1) {
      return;
    }

    this.endingAt$.next(serverNow() + seconds * 1000);
    this.liveLocal$.next();
  }

  cancelEnding(): void {
    this.endingAt$.next(null);
    this.liveLocal$.next();
  }

  finishService(): void {
    this.desk = undefined;
    // Saved setlists remain available for future use.
    this.setBroadcastSetlist(null);
    this.clearProjectionPreview();
    this.suspended = null;
    this.resetInvitation();

    this.endingAt$.next(null);
    this.ended$.next(true);

    this.messageService.updateCurrentSong({
      song: null,
      playbackId: null,
      projection: null,
      currentKey: '',
      currentSection: '',
      isPlaying: false,
      isPrayer: false,
      activeStepId: null,
      stepInstruction: '',
    });
  }

  // Service flow and reusable section templates.
  private announce(
    text: string,
    sender = RecipientRole.SONG_LEADER,
    recipients = [RecipientRole.MUSICIAN],
  ): void {
    this.messageService.sendMessage({
      type: MessageType.SERVICE_COORDINATION,
      content: { text },
      sender,
      recipients,
    });
  }

  broadcastCatalogueSong(song: Song, key: string): void {
    const previousOutput = structuredClone(
      activeProjectionSelection(this.snapshot())?.state ??
      this.currentState(),
    );

    if (this.broadcastSetlistIdSubject.value) {
      this.leaveSetlist();
    }

    this.ended$.next(false);
    this.endingAt$.next(null);
    this.activeEntryId = null;
    this.appliedSteps = [];
    this.nextOverride = null;

    const playbackId = this.generateId('playback');

    this.holdOutputForLeaderSong(playbackId, previousOutput);

    this.messageService.updateCurrentSong(
      {
        song: structuredClone({ ...song, keys: [key] }),
        playbackId,
        projection: null,
        currentKey: key,
        tempo: 0,
        currentSection: '',
        isPlaying: true,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: '',
      },
      RecipientRole.SONG_LEADER,
      false,
    );

    this.announce(
      `${song.title} · KEY ${key}`,
      RecipientRole.SONG_LEADER,
      [RecipientRole.MUSICIAN, RecipientRole.PROJECTION_TEAM],
    );

    this.songStarted$.next({ ...song, keys: [key] });
  }
  leaveSetlist(): void {
    const live = this.snapshot();
    if (!live.setlist.id) return;
    const saved = {
      setlist: structuredClone(live.setlist),
      activeEntryId: this.activeEntryId,
      nextOverride: this.nextOverride,
      appliedSteps: [...this.appliedSteps],
      current: structuredClone(live.current),
    };
    this.setBroadcastSetlist(null);
    this.suspended = saved;
    this.liveLocal$.next();
  }

  resumeSetlist(): void {
    const saved = this.suspended;
    if (!saved) return;
    this.broadcastSetlistIdSubject.next(saved.setlist.id);
    this.broadcastSetlistSubject.next(this.normalize(saved.setlist));
    this.nextOverride = saved.nextOverride;
    this.appliedSteps = saved.appliedSteps ?? [];
    this.activeEntryId = saved.activeEntryId;
    this.suspended = null;
    this.messageService.setCurrentSongStateFromRemote(saved.current);
    const id = saved.activeEntryId ?? saved.setlist.songs[0]?.entryId;
    if (id) this.selectEntry(id, false);
    this.liveLocal$.next();
  }

  prayerNow(): void {
    this.ended$.next(false);
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.messageService.updateCurrentSong(
      { isPrayer: true, activeStepId: null, stepInstruction: '' },
      RecipientRole.SONG_LEADER,
      false,
    );
    this.announce(
      `PRAYER · Play softly · KEY ${this.currentState().currentKey}`,
    );
  }

  finishPrayer(): void {
    this.messageService.updateCurrentSong(
      { isPrayer: false },
      RecipientRole.SONG_LEADER,
      false,
    );
    this.announce('Prayer finished');
  }

  setProjectionLyrics(playbackId: string, lyrics: string): boolean {
    const state = this.currentState();
    if (!state.song || state.playbackId !== playbackId || lyrics.length > 50000)
      return false;
    const blocks = parseLyrics(lyrics);
    const steps = state.song.steps?.length
      ? state.song.steps
      : blocks.map((b) => ({
          id: `lyrics_${b.id}`,
          label: b.label,
          instruction: '',
          keyAction: 'keep' as const,
        }));
    const patch = {
      lyrics,
      steps,
      structure: steps.map((step) => step.label),

      // Editing lyric blocks can invalidate their identifiers.
      // Restore automatic order when the lyrics actually change.
      arrangement:
        lyrics === state.song.lyrics
          ? state.song.arrangement ?? null
          : null,
    };
    const current = this.currentBroadcastEntry();
    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value!,
        current.song.entryId,
        patch,
      );
      const live = structuredClone(this.broadcastSetlistSubject.value);
      for (const section of live.sections)
        for (const song of section.songs)
          if (song.entryId === current.song.entryId) Object.assign(song, patch);
      this.broadcastSetlistSubject.next(this.normalize(live));
    }
    // Editing text blanks output; it does not replay musical actions.
    this.messageService.updateCurrentSong(
      {
        song: { ...state.song, ...patch },
        playbackId: this.generateId('playback'),
        projection: null,
        activeStepId: null,
      },
      RecipientRole.PROJECTION_TEAM,
      false,
    );
    return true;
  }

  requestProjection(stepId: string): void {
    const step = this.currentState().song?.steps?.find((s) => s.id === stepId);
    if (!step) return;
    this.announce(
      `PROJECTION · ${/^chorus/i.test(step.label) ? 'Chorus again' : 'Go to ' + step.label}`,
      RecipientRole.SONG_LEADER,
      [RecipientRole.PROJECTION_TEAM],
    );
  }

  stopSong(): void {
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.endingAt$.next(null);
    this.appliedSteps = [];
    this.messageService.updateCurrentSong(
      {
        song: null,
        currentKey: '',
        currentSection: '',
        playbackId: null,
        projection: null,
        activeStepId: null,
        stepInstruction: '',
        isPrayer: false,
        isPlaying: false,
      },
      RecipientRole.SONG_LEADER,
      false,
    );
    this.announce('Song broadcast stopped', RecipientRole.SONG_LEADER, [
      RecipientRole.MUSICIAN,
      RecipientRole.PROJECTION_TEAM,
    ]);
  }

  projectSlide(
    playbackId: string,
    slideId: string,
    runCommands = true,
  ): boolean {
    const state = this.currentState();

    if (
      !playbackId ||
      state.playbackId !== playbackId ||
      !state.song ||
      state.isPrayer
    ) {
      return false;
    }

    const slide = projectionSlides(
      state.song,
      this.projectionOptions$.value.layout,
    ).find((item) => item.id === slideId);

    if (!slide) return false;

    const prior = state.projection;

    const stanzaIdentity = (frame: {
      id: string;
      stanzaId?: string;
    }): string =>
      frame.stanzaId || frame.id.replace(/_[^_]+$/, '');

    const enteredStanza =
      !prior ||
      stanzaIdentity(prior) !== stanzaIdentity(slide);

    const repeatedPage = prior?.id === slide.id;
    const enteredOrRepeated = enteredStanza || repeatedPage;

    const whole = state.song.steps?.find((step) =>
      /^(whole|entire) song$/i.test(step.label.trim()),
    );

    const step = state.song.steps?.find(
      (item) => item.id === slide.stepId,
    );

    const keyBefore = state.currentKey;
    const directions: string[] = [];

    if (runCommands) {
      if (
        whole &&
        !this.appliedSteps.includes(`whole:${whole.id}`)
      ) {
        this.appliedSteps.push(`whole:${whole.id}`);

        this.activateStep(
          whole.id,
          RecipientRole.PROJECTION_TEAM,
          false,
        );

        if (whole.instruction?.trim()) {
          directions.push(whole.instruction.trim());
        }
      }

      if (enteredOrRepeated && step) {
        this.activateStep(
          step.id,
          RecipientRole.PROJECTION_TEAM,
          false,
        );

        if (step.instruction?.trim()) {
          directions.push(step.instruction.trim());
        }
      }
    }

    this.messageService.updateCurrentSong(
      {
        projection: { ...slide, blank: this.projectionHidden },
        activeStepId: step?.id ?? null,
        stepInstruction:
          step?.instruction || whole?.instruction || '',
      },
      RecipientRole.PROJECTION_TEAM,
      false,
    );

    const final = this.currentState();
    const keyChanged = final.currentKey !== keyBefore;
    const instructions = [...new Set(directions)];

    // Ordinary verse progress is informational, not a musical cue.
    if (runCommands && (keyChanged || instructions.length)) {
      this.announce(
        [
          slide.label,
          keyChanged ? `KEY ${final.currentKey}` : '',
          ...instructions,
        ]
          .filter(Boolean)
          .join(' · '),
        RecipientRole.PROJECTION_TEAM,
        [RecipientRole.MUSICIAN, RecipientRole.SONG_LEADER],
      );
    }

    return true;
  }

  setProjectionOptions(options: ProjectionOptions): boolean {
    const next = projectionOptions(options);
    const priorOptions = this.projectionOptions$.value;
    const state = this.currentState();
    const prior = state.projection;
    this.projectionOptions$.next(next);
    if (prior && state.song && next.layout !== priorOptions.layout) {
      const stanzaId = prior.stanzaId || prior.id.replace(/_[^_]+$/, '');
      const offset =
        priorOptions.layout === 'subtitles'
          ? prior.wordOffset || 0
          : prior.resumeOffset || 0;
      const pages = projectionSlides(state.song, next.layout).filter(
        (p) => p.stanzaId === stanzaId,
      );
      const page =
        next.layout === 'full'
          ? pages[0]
          : [...pages].reverse().find((p) => (p.wordOffset || 0) <= offset) ||
            pages[0];
      this.messageService.updateCurrentSong(
        {
          projection: page
            ? { ...page, blank: this.projectionHidden, resumeOffset: offset }
            : null,
        },
        RecipientRole.PROJECTION_TEAM,
        false,
      );
    }
    this.liveLocal$.next();
    return true;
  }

  blankProjection(playbackId: string, blank: boolean): boolean {
    const state = this.currentState();
    if (state.playbackId !== playbackId || !state.projection) return false;
    this.projectionHidden = blank;
    this.messageService.updateCurrentSong(
      { projection: { ...state.projection, blank } },
      RecipientRole.PROJECTION_TEAM,
      false,
    );
    return true;
  }

  activateStep(
    stepId: string,
    sender = RecipientRole.SONG_LEADER,
    notify = true,
  ): void {
    const state = this.currentState();
    const current = this.currentBroadcastEntry();
    const song = current?.song ?? state.song;

    if (!song || state.isPrayer) return;

    const step = song.steps?.find((item) => item.id === stepId);
    if (!step) return;

    let key = state.currentKey;

    const overridden = this.appliedSteps.includes(
      `key-override:${step.id}`,
    );

    let appliedKey = false;

    if (!overridden) {
      if (
        step.keyAction === 'set' &&
        step.key &&
        MUSICAL_KEYS.includes(
          step.key as (typeof MUSICAL_KEYS)[number],
        )
      ) {
        key = step.key;
        appliedKey = true;
      }

      if (
        (step.keyAction === 'up' || step.keyAction === 'down') &&
        !this.appliedSteps.includes(step.id)
      ) {
        const transposed = this.transpose(
          key,
          step.keyAction === 'up' ? 1 : -1,
        );

        // An unknown key must not consume the relative action.
        if (transposed !== null) {
          key = transposed;
          appliedKey = true;
        }
      }
    }

    if (appliedKey) {
      this.rememberAutomaticKey(step.id);
    }

    // Avoid rewriting the setlist for instructions that do not change its key.
    if (current && key !== current.song.liveKey) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value!,
        current.song.entryId,
        { liveKey: key },
      );

      this.patchLiveSong(current.song.entryId, key);
    }

    this.messageService.updateCurrentSong(
      {
        song: {
          ...song,
          liveKey: key,
          keys: key ? [key] : [],
        } as SetlistSong,
        currentKey: key,
        activeStepId: step.id,
        stepInstruction: step.instruction || '',
      },
      sender,
      false,
    );

    if (notify) {
      this.announce(
        `${step.label}${
          key ? ' · KEY ' + key : ''
        }${
          step.instruction ? ' · ' + step.instruction : ''
        }`,
        sender,
        [RecipientRole.MUSICIAN, RecipientRole.SONG_LEADER],
      );
    }
  }

  saveTemplate(name: string, setlistId: string): void {
    const list = this.setlistsSubject.value[setlistId];
    if (!list || !name.trim()) return;
    const id = this.generateId('template');
    const value: SectionTemplate = {
      id,
      name: name.trim(),
      sections: list.sections.map((s) => ({
        name: s.name,
        purpose: s.purpose ?? 'normal',
      })),
    };
    this.templates$.next({ ...this.templates$.value, [id]: value });
    this.templatesLocal$.next({ id, value });
  }

  createFromTemplate(name: string, templateId: string): string {
    const template = this.templates$.value[templateId];
    const id = this.createSetlist({ name });
    const sections: SetlistSection[] =
      templateId === 'sunday'
        ? ['Praise', 'Worship', 'Welcoming minister'].map((name, i) => ({
            id: this.generateId('section'),
            name,
            purpose: i === 2 ? 'minister' : 'normal',
            songs: [],
          }))
        : (template?.sections ?? []).map((s) => ({
            ...s,
            id: this.generateId('section'),
            songs: [],
          }));
    sections.forEach((section) => {
      if (section.purpose === 'minister') section.songs.push(this.makePrayer());
    });
    this.updateSetlist(id, { sections });
    return id;
  }

  private makePrayer(): SetlistSong {
    return {
      id: Date.now(),
      entryId: this.generateId('prayer'),
      kind: 'prayer',
      title: 'Prayer',
      plannedKey: '?',
      liveKey: '?',
      keys: ['?'],
      tempo: 0,
      structure: [],
      steps: [],
      notes: '',
    };
  }

  addPrayer(listId: string, sectionId: string): void {
    const list = this.setlistsSubject.value[listId];
    if (!list) return;
    this.updateSetlist(listId, {
      sections: list.sections.map((s) =>
        s.id === sectionId
          ? { ...s, songs: [...s.songs, this.makePrayer()] }
          : s,
      ),
    });
  }

  setSectionPurpose(
    listId: string,
    sectionId: string,
    purpose: 'normal' | 'minister',
  ): void {
    const list = this.setlistsSubject.value[listId];
    if (!list) return;
    this.updateSetlist(listId, {
      sections: list.sections.map((s) =>
        s.id !== sectionId
          ? s
          : {
              ...s,
              purpose,
              songs:
                purpose === 'minister' &&
                s.purpose !== 'minister' &&
                !s.songs.some((x) => x.kind === 'prayer')
                  ? [this.makePrayer(), ...s.songs]
                  : s.songs,
            },
      ),
    });
  }

  ingestInvitation(value: Partial<InvitationState> | null): void {
    this.invitation$.next({
      stage: value?.stage ?? 'waiting',
      hold: value?.hold ?? false,
      resolved: value?.resolved ?? false,
    });
  }

  private patchInvitation(patch: Partial<InvitationState>): void {
    this.invitation$.next({ ...this.invitation$.value, ...patch });
    this.invitationLocal$.next(patch);
  }

  resetInvitation(): void {
    this.patchInvitation({ stage: 'waiting', hold: false, resolved: false });
  }

  private setInvitationStage(stage: 'prepare' | 'come'): void {
    this.patchInvitation({ stage });
    this.announce(
      'Prepare the minister’s microphone',
      RecipientRole.SONG_LEADER,
      [RecipientRole.SOUND_TEAM],
    );
    this.announce(
      this.invitation$.value.hold
        ? 'INVITATION ON HOLD · Please wait'
        : stage === 'prepare'
          ? 'PREPARE TO TAKE THE PULPIT'
          : 'COME TO THE PULPIT',
      RecipientRole.SONG_LEADER,
      [RecipientRole.DEACON, RecipientRole.PASTOR, RecipientRole.SOUND_TEAM],
    );
  }

  holdInvitation(): void {
    this.patchInvitation({ hold: true, resolved: false });
    this.announce(
      'TECHNICAL HITCH · Song leader: buy a few minutes. Pastor and deacon: please wait.',
      RecipientRole.SOUND_TEAM,
      [RecipientRole.ALL],
    );
  }

  resolveInvitationIssue(): void {
    this.patchInvitation({ resolved: true });
    this.announce(
      'TECHNICAL ISSUE RESOLVED · Await song leader’s signal to continue.',
      RecipientRole.SOUND_TEAM,
      [RecipientRole.ALL],
    );
  }

  continueInvitation(): void {
    if (!this.invitation$.value.hold || !this.invitation$.value.resolved)
      return;
    this.patchInvitation({ hold: false, resolved: false });
    const stage = this.invitation$.value.stage;
    this.announce(
      stage === 'come'
        ? 'COME TO THE PULPIT'
        : stage === 'prepare'
          ? 'PREPARE TO TAKE THE PULPIT'
          : 'HOLD CLEARED · Not yet time to come',
      RecipientRole.SONG_LEADER,
      [RecipientRole.ALL],
    );
  }

  // --------------------------------------------------
  // Internal helpers
  // --------------------------------------------------

  private currentState(): CurrentSongState {
    return this.messageService.getCurrentSongState();
  }

  private currentBroadcastEntry(): {
    section: SetlistSection;
    song: SetlistSong;
  } | null {
    const entryId = (this.currentState().song as SetlistSong | null)?.entryId;

    return entryId
      ? this.findEntry(this.broadcastSetlistSubject.value, entryId)
      : null;
  }

  private findEntry(
    setlist: Setlist,
    entryId: string,
  ): {
    section: SetlistSection;
    song: SetlistSong;
  } | null {
    for (const section of setlist.sections) {
      const song = section.songs.find((entry) => entry.entryId === entryId);

      if (song) {
        return { section, song };
      }
    }

    return null;
  }

  private transpose(key: string, step: number): string | null {
    const index = MUSICAL_KEYS.indexOf(key as (typeof MUSICAL_KEYS)[number]);

    if (index < 0) {
      return null;
    }

    return MUSICAL_KEYS[
      (index + step + MUSICAL_KEYS.length) % MUSICAL_KEYS.length
    ];
  }

  private patchLiveSong(entryId: string, liveKey: string): void {
    const live = this.broadcastSetlistSubject.value;

    const sections = live.sections.map((section) => ({
      ...section,
      songs: section.songs.map((song) =>
        song.entryId === entryId
          ? {
              ...song,
              liveKey,
              keys: [liveKey],
            }
          : song,
      ),
    }));

    this.broadcastSetlistSubject.next(this.normalize({ ...live, sections }));
  }

  private commit(map: Record<string, Setlist>): void {
    this.setlistsSubject.next(map);
    this.recomputeActiveSetlist();

    // Saving a draft does not replace the broadcast snapshot.
    this.setlistsLocalSubject.next(map);
  }

  private recomputeActiveSetlist(): void {
    const activeId = this.activeSetlistIdSubject.value;

    const active = activeId ? this.setlistsSubject.value[activeId] : null;

    this.activeSetlistSubject.next(active ?? this.emptySetlist());
  }

  private normalize(raw: Setlist): Setlist {
    // Compatibility with older flat setlists.
    const sourceSections: SetlistSection[] =
      raw.sections ??
      (raw.songs?.length
        ? [
            {
              id: `${raw.id}_section`,
              name: 'Setlist',
              songs: raw.songs,
            },
          ]
        : []);

    const sections = sourceSections.map((section) => ({
      ...section,
      songs: (section.songs ?? []).map((song, index) => {
        const plannedKey = song.plannedKey ?? song.keys?.[0] ?? 'C';

        const liveKey = song.liveKey ?? song.keys?.[0] ?? plannedKey;

        return {
          ...song,
          entryId:
            song.entryId ?? `${raw.id}_${section.id}_${song.id}_${index}`,
          plannedKey,
          liveKey,
          keys: [liveKey],
          kind: song.kind ?? 'song',
          steps:
            song.steps ??
            (song.structure ?? []).map((label, i) => ({
              id: `${song.entryId ?? song.id}_step_${i}`,
              label,
              instruction: '',
              keyAction: 'keep' as const,
            })),
          structure: song.structure ?? [],
        };
      }),
    }));

    return {
      ...raw,
      date: new Date(raw.date),
      sections,
      songs: sections.flatMap((section) => section.songs),
    };
  }

  private emptySetlist(): Setlist {
    return {
      id: '',
      name: '',
      date: new Date(),
      sections: [],
      songs: [],
    };
  }

  private generateId(prefix: string): string {
    return (
      `${prefix}_${Date.now().toString(36)}_` +
      Math.random().toString(36).slice(2, 8)
    );
  }

  private rememberManualKeyOverride(): void {
    const state = this.currentState();

    const activeStep = state.song?.steps?.find(
      (step) => step.id === state.activeStepId,
    );

    const lastKeyMarker = this.appliedSteps.find(
      (value) => value.startsWith('last-key:'),
    );

    const affectedIds = new Set<string>();

    if (lastKeyMarker) {
      affectedIds.add(lastKeyMarker.slice('last-key:'.length));
    }

    if (activeStep && activeStep.keyAction !== 'keep') {
      affectedIds.add(activeStep.id);
    }

    for (const id of affectedIds) {
      const marker = `key-override:${id}`;

      if (!this.appliedSteps.includes(marker)) {
        this.appliedSteps.push(marker);
      }
    }
  }

  private rememberAutomaticKey(stepId: string): void {
    // Only one instruction is the most recent automatic key command.
    this.appliedSteps = this.appliedSteps.filter(
      (value) => !value.startsWith('last-key:'),
    );

    this.appliedSteps.push(`last-key:${stepId}`);

    if (!this.appliedSteps.includes(stepId)) {
      this.appliedSteps.push(stepId);
    }
  }

  private holdOutputForLeaderSong(
    nextPlaybackId: string,
    previousOutput?: CurrentSongState,
  ): void {
    const output =
      previousOutput ??
      activeProjectionSelection(this.snapshot())?.state ??
      this.currentState();

    if (output.song && output.projection && !output.isPrayer) {
      this.projectionSelection$.next({
        basePlaybackId: nextPlaybackId,
        state: structuredClone(output),
        awaitingLeader: true,
      });
    } else {
      this.projectionSelection$.next(null);
    }
  }

}
