import {
  ProjectionOptions,
  projectionSlides,
  projectionOptions,
} from './projection-model';

import {
  activeProjectionSelection,
} from './projection-state';

import {
  Message,
  MessageService,
  Song,
  CurrentSongState,
} from '../services/message.service';

import {
  SongService,
  LiveServiceSnapshot,
  SetlistSong,
} from '../services/song.service';

import {type DeckSlide,validSlideImage} from './deck-output';
import type { Scripture } from './bible';

export type ProjectionAction = {
  playbackId: string; actor?: string; token?: string; take?: boolean;
} & (
  | {kind:'deck'; slide: DeckSlide}
  | {kind:'scripture'; frame: Scripture}
  | {kind:'resume'}
  | {
  kind: 'select-song';
  song: Song;
  selectionId: string;
}
  | {
  kind: 'follow';
  leaderPlaybackId: string;
}
  | {
  kind: 'advance';
  setlistId: string;
  fromEntryId: string;
  fromSlideId: string | null;
  nextEntryId: string;
  nextPlaybackId: string;
}
  | {
  kind: 'options';
  frame?: Scripture;
  options: ProjectionOptions;
}
  | {
  kind: 'slide';
  slideId: string;
}
  | {
  kind: 'blank';
  blank: boolean;
  slide?: DeckSlide;
  frame?: Scripture;
}
  | {
  kind: 'lyrics';
  lyrics: string;
}
  );

export function nextProjectionEntry(
  live: LiveServiceSnapshot,
): SetlistSong | null {
  if (!live.setlist.id || !live.activeEntryId) return null;

  const entries = live.setlist.songs;

  if (live.nextOverride) {
    return entries.find(
      (entry) => entry.entryId === live.nextOverride,
    ) ?? null;
  }

  const index = entries.findIndex(
    (entry) => entry.entryId === live.activeEntryId,
  );

  return index >= 0 ? entries[index + 1] ?? null : null;
}

export function canAdvanceProjection(
  live: LiveServiceSnapshot,
): boolean {
  if (
    live.ended ||
    activeProjectionSelection(live) ||
    !nextProjectionEntry(live)
  ) {
    return false;
  }

  if (live.current.isPrayer) return true;

  const slides = projectionSlides(
    live.current.song,
    projectionOptions(live.projectionOptions).layout,
  );

  // A manually entered song may not have lyrics.
  if (!slides.length) return true;

  return live.current.projection?.id === slides[slides.length - 1].id;
}

interface ProjectionResult {
  room: any;
  cues: Message[];
  setlistsChanged: boolean;
  invitationChanged: boolean;
}

// Pure calculation. Firebase publishes only the committed result.
export function reduceProjection(
  room: any,
  action: ProjectionAction,
): ProjectionResult | null {
  room = room || {};

  // The current operator and generation are checked again on each Firebase retry.
  const desk = room.live?.desk;
  if (action.take && (!action.actor || !action.token ||
      !['select-song','scripture','deck','resume','follow'].includes(action.kind))) return null;
  if (desk && !action.take && (desk.owner !== action.actor || desk.token !== action.token)) return null;
  if (desk?.deck && !action.take && !['deck','blank','options'].includes(action.kind))return null;
  if (action.kind==='deck' && !action.take && !desk?.deck)return null;
  if (desk?.bible && !action.take && !['scripture','blank','options'].includes(action.kind)) return null;
  if (['resume','scripture'].includes(action.kind) && !action.take && !desk?.bible) return null;

  // Slide changes have no effect on the band's song, key or setlist.
  if(action.kind==='deck' || (action.kind==='blank' && desk?.deck)){
    const current=room.live;
    if(current?.ended)return null;
    const hidden=action.kind==='blank'?action.blank:!!(current?.projectionHidden ?? current?.current?.projection?.blank);
    const page=action.slide ?? desk?.deck;
    if(!page?.id || !Number.isInteger(page.number) || page.number<1 ||
      (!hidden && (!validSlideImage(page.image) || page.image.length>50000)))return null;
    const base=current ?? new SongService(new MessageService()).snapshot();
    const deck={id:page.id,number:page.number,image:hidden?'':page.image};
    const live={...base,projectionHidden:hidden,desk:{owner:action.actor,token:action.token,deck}};
    return {room:{...room,live},cues:[],setlistsChanged:false,invitationChanged:false};
  }

  const messages = new MessageService();
  const songs = new SongService(messages);

  songs.setSetlistsFromRemote(room.setlists ?? {});
  songs.ingestInvitation(room.invitation ?? null);
  songs.ingestLive(
    room.live ? structuredClone(room.live) : null,
  );

  const live = songs.snapshot();
  const selection = activeProjectionSelection(live);

  let lists = room.setlists ?? {};
  let setlistsChanged = false;
  let invitationChanged = false;

  const cues: Message[] = [];

  songs.setlistsLocal$.subscribe((value) => {
    lists = value;
    setlistsChanged = true;
  });

  songs.invitationLocal$.subscribe(() => {
    invitationChanged = true;
  });

  messages.messagesLocal$.subscribe((cue) => cues.push(cue));

  // This runs again on a transaction retry. Re-evaluate visibility and
  // layout from the actual live state before writing any Message text.
  const outputReading=(frame:Scripture|undefined,state:LiveServiceSnapshot)=>{
    if(!frame?.message)return frame;
    if(state.projectionHidden)return {
      title:'The Message',verse:0,line:0,message:{id:frame.message.id,reference:''},
      lines:[{id:'hidden',verse:0,text:''}]
    };
    const limit=state.projectionOptions?.layout==='subtitles'?2:6;
    return {...frame,lines:frame.lines.slice(0,limit)};
  };

  const finish = (
    nextLive: LiveServiceSnapshot,
    independent = false,
  ): ProjectionResult => ({
    room: JSON.parse(JSON.stringify({
      ...room,
      live: {
        ...nextLive,
        desk: action.take
          ? {owner: action.actor, token: action.token, bible: action.kind === 'scripture' ? outputReading(action.frame,nextLive) : undefined}
          : action.kind === 'scripture' || ((action.kind === 'options' || action.kind==='blank') && desk?.bible)
            ? {...desk, bible: outputReading(action.frame ?? desk.bible,nextLive)} : desk,
      },
      ...(!independent && setlistsChanged
        ? { setlists: lists }
        : {}),
      ...(!independent && invitationChanged
        ? { invitation: songs.invitation$.value }
        : {}),
    })),
    cues: independent ? [] : cues,
    setlistsChanged: !independent && setlistsChanged,
    invitationChanged: !independent && invitationChanged,
  });

  if (action.kind === 'scripture' || action.kind === 'resume') {
    return live.ended ? null : finish(live, true);
  }
  if (desk?.bible && action.kind === 'blank') {
    return finish({...live, projectionHidden:action.blank}, true);
  }

  if (action.kind === 'select-song') {
    if (
      (live.current.playbackId || '') !== action.playbackId ||
      live.ended ||
      live.current.isPrayer ||
      !action.selectionId ||
      !action.song?.title ||
      !action.song.lyrics ||
      action.song.lyrics.length > 50000
    ) {
      return null;
    }

    const first = projectionSlides(
      action.song,
      projectionOptions(live.projectionOptions).layout,
    )[0];

    if (!first) return null;

    const state: CurrentSongState = {
      song: structuredClone(action.song),
      playbackId: action.selectionId,
      currentKey: '',
      tempo: 0,
      isPlaying: true,
      isPrayer: false,
      projection: { ...first, blank: !!live.projectionHidden },
      activeStepId: null,
      stepInstruction: '',
    };

    return finish({
      ...live,
      projectionSelection: {
        basePlaybackId: live.current.playbackId || null,
        state,
        awaitingLeader: false,
      },
    }, true);
  }

  if (action.kind === 'follow') {
    const outputPlaybackId =
      selection?.state.playbackId ||
      live.current.playbackId ||
      '';

    if (
      action.playbackId !== outputPlaybackId ||
      action.leaderPlaybackId !== (live.current.playbackId || '') ||
      live.ended ||
      live.current.isPrayer ||
      !live.current.song
    ) {
      return null;
    }

    const slides = projectionSlides(
      live.current.song,
      projectionOptions(live.projectionOptions).layout,
    );

    const target =
      slides.find(
        (slide) => slide.id === live.current.projection?.id,
      ) ?? slides[0];

    if (!target) return null;

    songs.projectionSelection$.next(null);

    if (!songs.projectSlide(
      action.leaderPlaybackId,
      target.id,
      !!live.setlist.id,
    )) {
      return null;
    }

    return finish(songs.snapshot());
  }

  if (action.kind === 'advance') {
    if (
      action.playbackId !== (live.current.playbackId || '') ||
      action.setlistId !== live.setlist.id ||
      action.fromEntryId !== live.activeEntryId ||
      action.fromSlideId !== (live.current.projection?.id || null) ||
      !action.nextPlaybackId ||
      !canAdvanceProjection(live)
    ) {
      return null;
    }

    const next = nextProjectionEntry(live);

    // Reject a stale Next after the leader changed the upcoming song.
    if (!next || next.entryId !== action.nextEntryId) {
      return null;
    }

    songs.selectEntry(
      next.entryId,
      true,
      action.nextPlaybackId,
    );

    const started = songs.snapshot();

    if (!started.current.isPrayer && started.current.song) {
      const first = projectionSlides(
        started.current.song,
        projectionOptions(started.projectionOptions).layout,
      )[0];

      if (first) {
        songs.projectSlide(
          action.nextPlaybackId,
          first.id,
          true,
        );
      }
    }

    return finish(songs.snapshot());
  }

  const current = selection?.state || live.current;

  if (
    action.kind !== 'options' &&
    (
      !current.song ||
      current.playbackId !== action.playbackId
    )
  ) {
    return null;
  }

  if (selection) {
    // Independent or held output cannot change the band's arrangement.
    songs.ingestLive({
      ...live,
      setlist: {
        id: '',
        name: '',
        date: new Date(),
        sections: [],
        songs: [],
      },
      current,
      activeEntryId: null,
      appliedSteps: [],
      projectionSelection: null,
    });
  }

  const accepted =
    action.kind === 'options'
      ? songs.setProjectionOptions(action.options)
      : action.kind === 'slide'
        ? songs.projectSlide(
          action.playbackId,
          action.slideId,
          !selection && !!live.setlist.id,
        )
        : action.kind === 'blank'
          ? songs.blankProjection(
            action.playbackId,
            action.blank,
          )
          : songs.setProjectionLyrics(
            action.playbackId,
            action.lyrics,
          );

  if (!accepted) return null;

  const after = songs.snapshot();

  if (!selection) return finish(after);

  let leaderLive = live;

  if (action.kind === 'options') {
    const updatedLeader = reduceProjection(
      {
        ...room,
        live: { ...live, projectionSelection: null },
      },
      action,
    );

    if (!updatedLeader) return null;

    leaderLive = updatedLeader.room.live;
  }

  return finish({
    ...leaderLive,
    projectionHidden: after.projectionHidden,
    projectionOptions: after.projectionOptions,
    projectionSelection: {
      ...selection,
      state: after.current,
    },
  }, true);
}

export function reduceProjectionLive(
  live: any,
  action: ProjectionAction,
): any | null {
  // These operations need room-level state and side effects.
  if (action.kind === 'advance') return null;

  if (
    action.kind === 'lyrics' &&
    !live?.projectionSelection
  ) {
    return null;
  }

  const result = reduceProjection({ live }, action);

  if (
    !result ||
    result.cues.length ||
    result.setlistsChanged ||
    result.invitationChanged
  ) {
    return null;
  }

  return result.room.live;
}
export interface ProjectionKeyChange {
  entryId: string;
  before: string;
  after: string;
}

export interface ProjectionPerformanceResult {
  live: LiveServiceSnapshot;
  cues: Message[];
  setlistId: string;
  keyChanges: ProjectionKeyChange[];
}

/**
 * Calculate navigation using the active performance only.
 *
 * Saved setlists are not needed to navigate the broadcast copy.
 * Changed keys are returned separately for background persistence.
 *
 * Invitation changes and lyric editing retain the existing
 * room-level transaction.
 */
export function reduceProjectionPerformance(
  live: LiveServiceSnapshot | null,
  action: ProjectionAction,
): ProjectionPerformanceResult | null {
  if (!live) return null;

  if (action.kind === 'lyrics') {
    return null;
  }

  const setlist = live.setlist;
  const setlistId = setlist?.id || '';

  const result = reduceProjection(
    {
      live,
      setlists: setlistId
        ? { [setlistId]: setlist }
        : {},
    },
    action,
  );

  if (!result || result.invitationChanged) {
    return null;
  }

  const nextLive = result.room.live as LiveServiceSnapshot;

  const entries = (value: SetlistSong[] | undefined) =>
    new Map(
      (value ?? []).map((entry) => [entry.entryId, entry]),
    );

  const beforeEntries = entries(setlist?.songs);
  const afterEntries = entries(nextLive.setlist?.songs);

  const keyChanges: ProjectionKeyChange[] = [];

  if (
    setlistId &&
    nextLive.setlist?.id === setlistId
  ) {
    for (const [entryId, after] of afterEntries) {
      const before = beforeEntries.get(entryId);

      if (
        before &&
        before.liveKey !== after.liveKey
      ) {
        keyChanges.push({
          entryId,
          before: before.liveKey,
          after: after.liveKey,
        });
      }
    }
  }

  return {
    live: nextLive,
    cues: result.cues,
    setlistId,
    keyChanges,
  };
}
