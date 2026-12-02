var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __decorateClass = (decorators, target, key, kind) => {
  var result = kind > 1 ? void 0 : kind ? __getOwnPropDesc(target, key) : target;
  for (var i = decorators.length - 1, decorator; i >= 0; i--)
    if (decorator = decorators[i])
      result = (kind ? decorator(target, key, result) : decorator(result)) || result;
  if (kind && result) __defProp(target, key, result);
  return result;
};

// tests/service-regression.ts
import "@angular/compiler";
import assert from "node:assert/strict";

// src/app/services/message.service.ts
import { Injectable } from "@angular/core";
import { BehaviorSubject, Observable, Subject } from "rxjs";
var MessageService = class {
  cueDurationMs = 4e3;
  historyLimit = 200;
  // All messages received by this device, including its own messages.
  messagesSubject = new Subject();
  // Only messages created on this device. Firebase subscribes to this.
  messagesLocalSubject = new Subject();
  currentSongSubject = new BehaviorSubject({
    song: null,
    currentKey: "?",
    tempo: 0,
    isPlaying: false
  });
  // Only state changes initiated on this device.
  currentSongLocalSubject = new Subject();
  messages$ = this.messagesSubject.asObservable();
  messagesLocal$ = this.messagesLocalSubject.asObservable();
  currentSong$ = this.currentSongSubject.asObservable();
  currentSongLocal$ = this.currentSongLocalSubject.asObservable();
  messageHistory = [];
  getCurrentSongState() {
    return this.currentSongSubject.getValue();
  }
  sendMessage(message) {
    const now = Date.now();
    const completeMessage = {
      ...message,
      id: this.generateId(),
      timestamp: new Date(now),
      acknowledged: false,
      expiresAt: now + this.cueDurationMs
    };
    this.rememberMessage(completeMessage);
    this.messagesSubject.next(completeMessage);
    this.messagesLocalSubject.next(completeMessage);
  }
  receiveExternalMessage(message) {
    if (!message?.id || !Array.isArray(message.recipients) || !message.content) {
      return;
    }
    const alreadyReceived = this.messageHistory.some(
      (existing) => existing.id === message.id
    );
    if (alreadyReceived) {
      return;
    }
    const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp);
    if (!Number.isFinite(timestamp.getTime())) {
      return;
    }
    const receivedMessage = {
      ...message,
      timestamp
    };
    this.rememberMessage(receivedMessage);
    this.messagesSubject.next(receivedMessage);
  }
  updateCurrentSong(songState, sender = "SONG_LEADER" /* SONG_LEADER */, announce = true) {
    const currentState = this.currentSongSubject.getValue();
    const nextState = {
      ...currentState,
      ...songState
    };
    this.currentSongSubject.next(nextState);
    this.currentSongLocalSubject.next(nextState);
    if (announce && songState.currentKey) {
      this.sendMessage({
        type: "KEY_CHANGE" /* KEY_CHANGE */,
        content: {
          key: songState.currentKey
        },
        sender,
        recipients: ["ALL" /* ALL */]
      });
    }
    if (announce && songState.song && songState.song !== currentState.song && !songState.currentKey) {
      this.sendMessage({
        type: "GENERAL_COMMUNICATION" /* GENERAL_COMMUNICATION */,
        content: {
          text: `Now playing: ${songState.song.title}`
        },
        sender,
        recipients: ["MUSICIAN" /* MUSICIAN */]
      });
    }
  }
  setCurrentSongStateFromRemote(state) {
    this.currentSongSubject.next(state);
  }
  getMessagesForRole(role) {
    return new Observable((observer) => {
      const subscription = this.messages$.subscribe((message) => {
        const recipients = message.recipients;
        if (!Array.isArray(recipients)) {
          return;
        }
        const intendedForRole = recipients.includes(role) || recipients.includes("ALL" /* ALL */);
        if (!intendedForRole) {
          return;
        }
        const timestamp = message.timestamp instanceof Date ? message.timestamp.getTime() : new Date(message.timestamp).getTime();
        const expiresAt = message.expiresAt ?? timestamp + this.cueDurationMs;
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          return;
        }
        observer.next(message);
      });
      return () => subscription.unsubscribe();
    });
  }
  acknowledgeMessage(messageId, role) {
    const message = this.messageHistory.find(
      (existing) => existing.id === messageId
    );
    if (!message) {
      return;
    }
    message.acknowledged = true;
    this.messagesSubject.next({ ...message });
  }
  getMessageHistory() {
    return [...this.messageHistory];
  }
  rememberMessage(message) {
    this.messageHistory = [...this.messageHistory, message].slice(
      -this.historyLimit
    );
  }
  generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
};
MessageService = __decorateClass([
  Injectable({
    providedIn: "root"
  })
], MessageService);

// src/app/services/song.service.ts
import { Injectable as Injectable2 } from "@angular/core";
import { BehaviorSubject as BehaviorSubject2, Subject as Subject2 } from "rxjs";
var MUSICAL_KEYS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "Bb",
  "B"
];
var SongService = class {
  constructor(messageService) {
    this.messageService = messageService;
    this.messageService.currentSongLocal$.subscribe(() => {
      this.liveLocal$.next();
    });
  }
  setlistsSubject = new BehaviorSubject2({});
  activeSetlistIdSubject = new BehaviorSubject2(
    null
  );
  activeSetlistSubject = new BehaviorSubject2(
    this.emptySetlist()
  );
  broadcastSetlistIdSubject = new BehaviorSubject2(null);
  broadcastSetlistSubject = new BehaviorSubject2(
    this.emptySetlist()
  );
  // Subjects deliberately have no initial value.
  // Opening a screen must not publish empty defaults to Firebase.
  setlistsLocalSubject = new Subject2();
  activeSetlistLocalSubject = new Subject2();
  broadcastSetlistLocalSubject = new Subject2();
  liveLocal$ = new Subject2();
  songStarted$ = new Subject2();
  endingAt$ = new BehaviorSubject2(null);
  ended$ = new BehaviorSubject2(false);
  setlists$ = this.setlistsSubject.asObservable();
  activeSetlistId$ = this.activeSetlistIdSubject.asObservable();
  broadcastSetlistId$ = this.broadcastSetlistIdSubject.asObservable();
  setlist$ = this.activeSetlistSubject.asObservable();
  broadcastSetlist$ = this.broadcastSetlistSubject.asObservable();
  setlistsLocal$ = this.setlistsLocalSubject.asObservable();
  // Retained while we replace the existing Firebase transport.
  activeSetlistLocal$ = this.activeSetlistLocalSubject.asObservable();
  broadcastSetlistLocal$ = this.broadcastSetlistLocalSubject.asObservable();
  projectionPreviewSubject = new BehaviorSubject2(null);
  projectionPreviewLocalSubject = new Subject2();
  projectionPreview$ = this.projectionPreviewSubject.asObservable();
  projectionPreviewLocal$ = this.projectionPreviewLocalSubject.asObservable();
  templates$ = new BehaviorSubject2(
    {}
  );
  templatesLocal$ = new Subject2();
  invitation$ = new BehaviorSubject2({
    stage: "waiting",
    hold: false,
    resolved: false
  });
  invitationLocal$ = new Subject2();
  activeEntryId = null;
  appliedSteps = [];
  suspended = null;
  nextOverride = null;
  // --------------------------------------------------
  // State exchanged with Firebase
  // --------------------------------------------------
  snapshot() {
    return {
      setlist: this.broadcastSetlistSubject.value,
      current: this.currentState(),
      nextOverride: this.nextOverride,
      endingAt: this.endingAt$.value,
      ended: this.ended$.value,
      activeEntryId: this.activeEntryId,
      appliedSteps: [...this.appliedSteps],
      suspended: this.suspended ?? null
    };
  }
  ingestLive(value) {
    const setlist = value?.setlist ? this.normalize(value.setlist) : this.emptySetlist();
    this.activeEntryId = value?.activeEntryId ?? value?.current?.song?.entryId ?? null;
    this.appliedSteps = value?.appliedSteps ?? [];
    this.suspended = value?.suspended ? { ...value.suspended, setlist: this.normalize(value.suspended.setlist) } : null;
    this.nextOverride = value?.nextOverride ?? null;
    this.broadcastSetlistIdSubject.next(setlist.id || null);
    this.broadcastSetlistSubject.next(setlist);
    this.endingAt$.next(value?.endingAt ?? null);
    this.ended$.next(value?.ended ?? false);
    this.messageService.setCurrentSongStateFromRemote(
      value?.current ?? {
        song: null,
        currentKey: "?",
        tempo: 0,
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      }
    );
  }
  setSetlistsFromRemote(remoteMap) {
    const normalized = {};
    Object.entries(remoteMap || {}).forEach(([id2, value]) => {
      normalized[id2] = this.normalize(value);
    });
    this.setlistsSubject.next(normalized);
    this.recomputeActiveSetlist();
  }
  setActiveSetlistFromRemote(id2) {
    this.setActiveSetlist(id2, true);
  }
  setBroadcastSetlistFromRemote(id2) {
    this.setBroadcastSetlist(id2, true);
  }
  shareSetlistWithProjection(setlistId) {
    const saved2 = this.setlistsSubject.value[setlistId];
    if (!saved2?.songs.length) {
      return false;
    }
    const preview = {
      setlist: this.normalize(structuredClone(saved2)),
      sharedAt: Date.now()
    };
    this.projectionPreviewSubject.next(preview);
    this.projectionPreviewLocalSubject.next(preview);
    this.messageService.sendMessage({
      type: "SERVICE_COORDINATION" /* SERVICE_COORDINATION */,
      content: {
        text: `Setlist shared for preparation: ${saved2.name}`
      },
      sender: "SONG_LEADER" /* SONG_LEADER */,
      recipients: ["projection_team" /* PROJECTION_TEAM */]
    });
    return true;
  }
  clearProjectionPreview() {
    this.projectionPreviewSubject.next(null);
    this.projectionPreviewLocalSubject.next(null);
  }
  ingestProjectionPreview(value) {
    if (!value?.setlist?.id) {
      this.projectionPreviewSubject.next(null);
      return;
    }
    this.projectionPreviewSubject.next({
      setlist: this.normalize(value.setlist),
      sharedAt: value.sharedAt
    });
  }
  // --------------------------------------------------
  // Setlist management
  // --------------------------------------------------
  createSetlist(input) {
    const id2 = this.generateId("setlist");
    const setlist = this.normalize({
      id: id2,
      name: input.name.trim(),
      date: input.date ?? /* @__PURE__ */ new Date(),
      sections: [],
      songs: [],
      lastUpdated: Date.now()
    });
    this.commit({
      ...this.setlistsSubject.value,
      [id2]: setlist
    });
    this.setActiveSetlist(id2);
    return id2;
  }
  updateSetlist(id2, patch) {
    const current = this.setlistsSubject.value[id2];
    if (!current) {
      return;
    }
    const updated = this.normalize({
      ...current,
      ...patch,
      lastUpdated: Date.now()
    });
    this.commit({
      ...this.setlistsSubject.value,
      [id2]: updated
    });
  }
  deleteSetlist(id2) {
    const map = { ...this.setlistsSubject.value };
    delete map[id2];
    this.commit(map);
    if (this.suspended?.setlist.id === id2) {
      this.suspended = null;
      this.liveLocal$.next();
    }
    if (this.activeSetlistIdSubject.value === id2) {
      this.setActiveSetlist(null);
    }
    if (this.broadcastSetlistIdSubject.value === id2) {
      this.setBroadcastSetlist(null);
    }
    if (this.projectionPreviewSubject.value?.setlist.id === id2) {
      this.clearProjectionPreview();
    }
  }
  setActiveSetlist(id2, silent = false) {
    this.activeSetlistIdSubject.next(id2);
    this.recomputeActiveSetlist();
    if (!silent) {
      this.activeSetlistLocalSubject.next(id2);
    }
  }
  // --------------------------------------------------
  // Broadcasting and applying structural edits
  // --------------------------------------------------
  setBroadcastSetlist(id2, silent = false) {
    const draft = id2 ? this.setlistsSubject.value[id2] : null;
    if (id2 && !draft?.songs.length) {
      return;
    }
    const previous = this.broadcastSetlistSubject.value;
    const applyingLiveChanges = !!id2 && previous.id === id2;
    const existingLiveKeys = new Map(
      previous.songs.map((song) => [song.entryId, song.liveKey])
    );
    const next = draft ? this.normalize(structuredClone(draft)) : this.emptySetlist();
    if (applyingLiveChanges) {
      next.sections.forEach((section) => {
        section.songs.forEach((song) => {
          const liveKey = existingLiveKeys.get(song.entryId);
          if (liveKey !== void 0) {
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
      if (id2) {
        this.suspended = null;
        if (!silent) this.resetInvitation();
      }
    }
    if (this.nextOverride && !next.songs.some((song) => song.entryId === this.nextOverride)) {
      this.nextOverride = null;
    }
    this.broadcastSetlistIdSubject.next(id2);
    this.broadcastSetlistSubject.next(next);
    this.ended$.next(false);
    this.endingAt$.next(null);
    if (silent) {
      return;
    }
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const retainedCurrentSong = applyingLiveChanges ? next.songs.find((song) => song.entryId === currentId) : null;
    if (next.songs.length) {
      this.selectEntry(
        retainedCurrentSong?.entryId ?? next.songs[0].entryId,
        false
      );
    } else {
      this.messageService.updateCurrentSong({
        song: null,
        currentSection: "",
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      });
    }
    this.liveLocal$.next();
  }
  // --------------------------------------------------
  // Sections
  // --------------------------------------------------
  addSection(setlistId, name) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !name.trim()) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: [
        ...setlist.sections,
        {
          id: this.generateId("section"),
          name: name.trim(),
          songs: []
        }
      ]
    });
  }
  renameSection(setlistId, sectionId, name) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !name.trim()) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map(
        (section) => section.id === sectionId ? { ...section, name: name.trim() } : section
      )
    });
  }
  removeSection(setlistId, sectionId) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.filter((section) => section.id !== sectionId)
    });
  }
  moveSection(setlistId, sectionId, direction) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    const sections2 = [...setlist.sections];
    const from = sections2.findIndex((section) => section.id === sectionId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= sections2.length) {
      return;
    }
    [sections2[from], sections2[to]] = [sections2[to], sections2[from]];
    this.updateSetlist(setlistId, { sections: sections2 });
  }
  // --------------------------------------------------
  // Song entries
  // --------------------------------------------------
  addSong(setlistId, sectionId, input) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !input.title.trim()) {
      return;
    }
    const song = {
      ...structuredClone(input.catalogueSong ?? {}),
      id: Date.now() + Math.floor(Math.random() * 1e3),
      entryId: this.generateId("song"),
      title: input.title.trim(),
      keys: [input.key],
      plannedKey: input.key,
      liveKey: input.key,
      tempo: 0,
      notes: input.notes?.trim() || void 0,
      structure: input.structure ?? []
    };
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map(
        (section) => section.id === sectionId ? {
          ...section,
          songs: [...section.songs, song]
        } : section
      )
    });
  }
  updateSong(setlistId, entryId, patch) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.map(
          (song) => song.entryId === entryId ? {
            ...song,
            ...patch,
            keys: [patch.liveKey ?? song.liveKey]
          } : song
        )
      }))
    });
  }
  removeSong(setlistId, entryId) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.filter((song) => song.entryId !== entryId)
      }))
    });
  }
  moveSong(setlistId, sectionId, entryId, direction) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    const sections2 = setlist.sections.map((section) => {
      if (section.id !== sectionId) {
        return section;
      }
      const songs2 = [...section.songs];
      const from = songs2.findIndex((song) => song.entryId === entryId);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= songs2.length) {
        return section;
      }
      [songs2[from], songs2[to]] = [songs2[to], songs2[from]];
      return { ...section, songs: songs2 };
    });
    this.updateSetlist(setlistId, { sections: sections2 });
  }
  moveSongToSection(setlistId, entryId, targetId) {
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
          ...section.id === targetId ? [song] : []
        ]
      }))
    });
  }
  // --------------------------------------------------
  // Current song and up next
  // --------------------------------------------------
  selectEntry(entryId, clearOverride = true) {
    const found = this.findEntry(this.broadcastSetlistSubject.value, entryId);
    if (!found) {
      return;
    }
    if (clearOverride) {
      this.nextOverride = null;
    }
    const changedEntry = this.activeEntryId !== entryId;
    const retainStep = !changedEntry && !!found.song.steps?.some(
      (step) => step.id === this.currentState().activeStepId
    );
    this.activeEntryId = entryId;
    if (changedEntry) this.appliedSteps = [];
    const prayer2 = found.song.kind === "prayer";
    const entries = this.broadcastSetlistSubject.value.songs;
    const accompanimentStart = this.nextOverride ? entries.findIndex((item) => item.entryId === this.nextOverride) : entries.findIndex((item) => item.entryId === entryId) + 1;
    const accompaniment = prayer2 ? entries.slice(Math.max(0, accompanimentStart)).find((item) => item.kind !== "prayer") ?? null : found.song;
    const key = accompaniment?.liveKey ?? this.currentState().currentKey;
    this.messageService.updateCurrentSong(
      {
        song: accompaniment,
        currentKey: key,
        currentSection: found.section.name,
        isPlaying: true,
        isPrayer: prayer2,
        activeStepId: retainStep ? this.currentState().activeStepId ?? null : null,
        stepInstruction: prayer2 ? found.song.notes ?? "" : retainStep ? this.currentState().stepInstruction ?? "" : ""
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    if (accompaniment)
      this.songStarted$.next({ ...accompaniment, keys: [key] });
    if (prayer2)
      this.announce(
        accompaniment ? `PRAYER \xB7 Play ${accompaniment.title} softly \xB7 KEY ${key}${found.song.notes ? " \xB7 " + found.song.notes : ""}` : `PRAYER \xB7 Play softly \xB7 KEY ${key}`
      );
    else if (changedEntry)
      this.announce(
        `${found.song.title} \xB7 KEY ${key}${found.song.notes ? " \xB7 " + found.song.notes : ""}`
      );
    if (found.section.purpose === "minister") {
      const stage = this.invitation$.value.stage;
      if (stage !== "come" && (!prayer2 || stage === "waiting")) {
        this.setInvitationStage(prayer2 ? "prepare" : "come");
      }
    }
  }
  setNext(entryId) {
    this.nextOverride = entryId;
    if (this.currentState().isPrayer && this.activeEntryId) {
      this.selectEntry(this.activeEntryId, false);
      return;
    }
    this.broadcastSetlistSubject.next(this.broadcastSetlistSubject.value);
    this.liveLocal$.next();
  }
  getNextSong() {
    const songs2 = this.broadcastSetlistSubject.value.songs;
    if (this.nextOverride) {
      return songs2.find((song) => song.entryId === this.nextOverride) ?? null;
    }
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const currentIndex = songs2.findIndex((song) => song.entryId === currentId);
    return songs2[currentIndex + 1] ?? null;
  }
  nextEntry() {
    const next = this.getNextSong();
    if (next) {
      this.selectEntry(next.entryId);
    }
  }
  previousEntry() {
    const songs2 = this.broadcastSetlistSubject.value.songs;
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const currentIndex = songs2.findIndex((song) => song.entryId === currentId);
    const previous = songs2[currentIndex - 1];
    if (previous) {
      this.selectEntry(previous.entryId);
    }
  }
  // --------------------------------------------------
  // Persistent key changes
  // --------------------------------------------------
  setDirectKey(key, sender = "SONG_LEADER" /* SONG_LEADER */) {
    this.ended$.next(false);
    const current = this.currentBroadcastEntry();
    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value,
        current.song.entryId,
        { liveKey: key }
      );
      this.patchLiveSong(current.song.entryId, key);
    }
    const updatedSong = current ? {
      ...current.song,
      liveKey: key,
      keys: [key]
    } : null;
    this.messageService.updateCurrentSong(
      {
        currentKey: key,
        ...updatedSong ? { song: updatedSong } : {}
      },
      sender
    );
  }
  transposeCurrent(step) {
    const current = this.currentBroadcastEntry();
    const oldKey = this.currentState().currentKey;
    const newKey = this.transpose(oldKey, step);
    if (!newKey) {
      return;
    }
    if (current) {
      const setlistId = this.broadcastSetlistIdSubject.value;
      const section = current.section;
      const start = section.songs.findIndex(
        (song) => song.entryId === current.song.entryId
      );
      const songs2 = [...section.songs];
      const changedKeys = /* @__PURE__ */ new Map();
      for (let index = start; index < songs2.length; index++) {
        const song = songs2[index];
        if (song.kind === "prayer" || song.liveKey !== oldKey) {
          break;
        }
        songs2[index] = {
          ...song,
          liveKey: newKey,
          keys: [newKey]
        };
        changedKeys.set(song.entryId, newKey);
      }
      const draft = this.setlistsSubject.value[setlistId];
      if (draft) {
        this.updateSetlist(setlistId, {
          sections: draft.sections.map((draftSection) => ({
            ...draftSection,
            songs: draftSection.songs.map((song) => {
              const key = changedKeys.get(song.entryId);
              return key !== void 0 ? {
                ...song,
                liveKey: key,
                keys: [key]
              } : song;
            })
          }))
        });
      }
      const live = this.broadcastSetlistSubject.value;
      const sections2 = live.sections.map(
        (liveSection) => liveSection.id === section.id ? { ...liveSection, songs: songs2 } : liveSection
      );
      this.broadcastSetlistSubject.next(this.normalize({ ...live, sections: sections2 }));
    }
    const updatedSong = current ? {
      ...current.song,
      liveKey: newKey,
      keys: [newKey]
    } : null;
    this.messageService.updateCurrentSong({
      currentKey: newKey,
      ...updatedSong ? { song: updatedSong } : {}
    });
  }
  // --------------------------------------------------
  // Ending a service
  // --------------------------------------------------
  startEnding(seconds) {
    if (!Number.isFinite(seconds) || seconds < 1) {
      return;
    }
    this.endingAt$.next(Date.now() + seconds * 1e3);
    this.liveLocal$.next();
  }
  cancelEnding() {
    this.endingAt$.next(null);
    this.liveLocal$.next();
  }
  finishService() {
    this.setBroadcastSetlist(null);
    this.clearProjectionPreview();
    this.suspended = null;
    this.resetInvitation();
    this.endingAt$.next(null);
    this.ended$.next(true);
    this.messageService.updateCurrentSong({
      song: null,
      currentKey: "?",
      currentSection: "",
      isPlaying: false,
      isPrayer: false,
      activeStepId: null,
      stepInstruction: ""
    });
  }
  // Service flow and reusable section templates.
  announce(text, sender = "SONG_LEADER" /* SONG_LEADER */, recipients = ["MUSICIAN" /* MUSICIAN */]) {
    this.messageService.sendMessage({
      type: "SERVICE_COORDINATION" /* SERVICE_COORDINATION */,
      content: { text },
      sender,
      recipients
    });
  }
  broadcastCatalogueSong(song, key) {
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.ended$.next(false);
    this.endingAt$.next(null);
    this.activeEntryId = null;
    this.appliedSteps = [];
    this.nextOverride = null;
    this.messageService.updateCurrentSong(
      {
        song: structuredClone({ ...song, keys: [key] }),
        currentKey: key,
        tempo: 0,
        currentSection: "",
        isPlaying: true,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce(`${song.title} \xB7 KEY ${key}`, "SONG_LEADER" /* SONG_LEADER */, [
      "MUSICIAN" /* MUSICIAN */,
      "projection_team" /* PROJECTION_TEAM */
    ]);
    this.songStarted$.next({ ...song, keys: [key] });
  }
  leaveSetlist() {
    const live = this.snapshot();
    if (!live.setlist.id) return;
    const saved2 = {
      setlist: structuredClone(live.setlist),
      activeEntryId: this.activeEntryId,
      nextOverride: this.nextOverride,
      appliedSteps: [...this.appliedSteps],
      current: structuredClone(live.current)
    };
    this.setBroadcastSetlist(null);
    this.suspended = saved2;
    this.liveLocal$.next();
  }
  resumeSetlist() {
    const saved2 = this.suspended;
    if (!saved2) return;
    this.broadcastSetlistIdSubject.next(saved2.setlist.id);
    this.broadcastSetlistSubject.next(this.normalize(saved2.setlist));
    this.nextOverride = saved2.nextOverride;
    this.appliedSteps = saved2.appliedSteps ?? [];
    this.activeEntryId = saved2.activeEntryId;
    this.suspended = null;
    this.messageService.setCurrentSongStateFromRemote(saved2.current);
    const id2 = saved2.activeEntryId ?? saved2.setlist.songs[0]?.entryId;
    if (id2) this.selectEntry(id2, false);
    this.liveLocal$.next();
  }
  prayerNow() {
    this.ended$.next(false);
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.messageService.updateCurrentSong(
      { isPrayer: true, activeStepId: null, stepInstruction: "" },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce(
      `PRAYER \xB7 Play softly \xB7 KEY ${this.currentState().currentKey}`
    );
  }
  finishPrayer() {
    this.messageService.updateCurrentSong(
      { isPrayer: false },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce("Prayer finished");
  }
  activateStep(stepId) {
    const current = this.currentBroadcastEntry();
    const song = current?.song ?? this.currentState().song;
    if (!song || this.currentState().isPrayer) return;
    const step = song.steps?.find((item) => item.id === stepId);
    if (!step) return;
    let key = this.currentState().currentKey;
    if (step.keyAction === "set" && step.key) key = step.key;
    if (!this.appliedSteps.includes(step.id)) {
      if (step.keyAction === "up" || step.keyAction === "down") {
        key = this.transpose(key, step.keyAction === "up" ? 1 : -1) ?? key;
        if (MUSICAL_KEYS.includes(key))
          this.appliedSteps.push(step.id);
      }
    }
    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value,
        current.song.entryId,
        { liveKey: key }
      );
      this.patchLiveSong(current.song.entryId, key);
    }
    this.messageService.updateCurrentSong(
      {
        song: { ...song, liveKey: key, keys: [key] },
        currentKey: key,
        activeStepId: step.id,
        stepInstruction: step.instruction
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce(
      `${step.label} \xB7 KEY ${key}${step.instruction ? " \xB7 " + step.instruction : ""}`
    );
  }
  saveTemplate(name, setlistId) {
    const list2 = this.setlistsSubject.value[setlistId];
    if (!list2 || !name.trim()) return;
    const id2 = this.generateId("template");
    const value = {
      id: id2,
      name: name.trim(),
      sections: list2.sections.map((s) => ({
        name: s.name,
        purpose: s.purpose ?? "normal"
      }))
    };
    this.templates$.next({ ...this.templates$.value, [id2]: value });
    this.templatesLocal$.next({ id: id2, value });
  }
  createFromTemplate(name, templateId) {
    const template2 = this.templates$.value[templateId];
    const id2 = this.createSetlist({ name });
    const sections2 = templateId === "sunday" ? ["Praise", "Worship", "Welcoming minister"].map((name2, i) => ({
      id: this.generateId("section"),
      name: name2,
      purpose: i === 2 ? "minister" : "normal",
      songs: []
    })) : (template2?.sections ?? []).map((s) => ({
      ...s,
      id: this.generateId("section"),
      songs: []
    }));
    sections2.forEach((section) => {
      if (section.purpose === "minister") section.songs.push(this.makePrayer());
    });
    this.updateSetlist(id2, { sections: sections2 });
    return id2;
  }
  makePrayer() {
    return {
      id: Date.now(),
      entryId: this.generateId("prayer"),
      kind: "prayer",
      title: "Prayer",
      plannedKey: "?",
      liveKey: "?",
      keys: ["?"],
      tempo: 0,
      structure: [],
      steps: [],
      notes: ""
    };
  }
  addPrayer(listId, sectionId) {
    const list2 = this.setlistsSubject.value[listId];
    if (!list2) return;
    this.updateSetlist(listId, {
      sections: list2.sections.map(
        (s) => s.id === sectionId ? { ...s, songs: [...s.songs, this.makePrayer()] } : s
      )
    });
  }
  setSectionPurpose(listId, sectionId, purpose) {
    const list2 = this.setlistsSubject.value[listId];
    if (!list2) return;
    this.updateSetlist(listId, {
      sections: list2.sections.map(
        (s) => s.id !== sectionId ? s : {
          ...s,
          purpose,
          songs: purpose === "minister" && s.purpose !== "minister" && !s.songs.some((x) => x.kind === "prayer") ? [this.makePrayer(), ...s.songs] : s.songs
        }
      )
    });
  }
  ingestInvitation(value) {
    this.invitation$.next({
      stage: value?.stage ?? "waiting",
      hold: value?.hold ?? false,
      resolved: value?.resolved ?? false
    });
  }
  patchInvitation(patch) {
    this.invitation$.next({ ...this.invitation$.value, ...patch });
    this.invitationLocal$.next(patch);
  }
  resetInvitation() {
    this.patchInvitation({ stage: "waiting", hold: false, resolved: false });
  }
  setInvitationStage(stage) {
    this.patchInvitation({ stage });
    this.announce(
      "Prepare the minister\u2019s microphone",
      "SONG_LEADER" /* SONG_LEADER */,
      ["SOUND_TEAM" /* SOUND_TEAM */]
    );
    this.announce(
      this.invitation$.value.hold ? "INVITATION ON HOLD \xB7 Please wait" : stage === "prepare" ? "PREPARE TO TAKE THE PULPIT" : "COME TO THE PULPIT",
      "SONG_LEADER" /* SONG_LEADER */,
      ["DEACON" /* DEACON */, "PASTOR" /* PASTOR */, "SOUND_TEAM" /* SOUND_TEAM */]
    );
  }
  holdInvitation() {
    this.patchInvitation({ hold: true, resolved: false });
    this.announce(
      "TECHNICAL HITCH \xB7 Song leader: buy a few minutes. Pastor and deacon: please wait.",
      "SOUND_TEAM" /* SOUND_TEAM */,
      ["ALL" /* ALL */]
    );
  }
  resolveInvitationIssue() {
    this.patchInvitation({ resolved: true });
    this.announce(
      "TECHNICAL ISSUE RESOLVED \xB7 Await song leader\u2019s signal to continue.",
      "SOUND_TEAM" /* SOUND_TEAM */,
      ["ALL" /* ALL */]
    );
  }
  continueInvitation() {
    if (!this.invitation$.value.hold || !this.invitation$.value.resolved)
      return;
    this.patchInvitation({ hold: false, resolved: false });
    const stage = this.invitation$.value.stage;
    this.announce(
      stage === "come" ? "COME TO THE PULPIT" : stage === "prepare" ? "PREPARE TO TAKE THE PULPIT" : "HOLD CLEARED \xB7 Not yet time to come",
      "SONG_LEADER" /* SONG_LEADER */,
      ["ALL" /* ALL */]
    );
  }
  // --------------------------------------------------
  // Internal helpers
  // --------------------------------------------------
  currentState() {
    return this.messageService.getCurrentSongState();
  }
  currentBroadcastEntry() {
    const entryId = this.currentState().song?.entryId;
    return entryId ? this.findEntry(this.broadcastSetlistSubject.value, entryId) : null;
  }
  findEntry(setlist, entryId) {
    for (const section of setlist.sections) {
      const song = section.songs.find((entry) => entry.entryId === entryId);
      if (song) {
        return { section, song };
      }
    }
    return null;
  }
  transpose(key, step) {
    const index = MUSICAL_KEYS.indexOf(key);
    if (index < 0) {
      return null;
    }
    return MUSICAL_KEYS[(index + step + MUSICAL_KEYS.length) % MUSICAL_KEYS.length];
  }
  patchLiveSong(entryId, liveKey) {
    const live = this.broadcastSetlistSubject.value;
    const sections2 = live.sections.map((section) => ({
      ...section,
      songs: section.songs.map(
        (song) => song.entryId === entryId ? {
          ...song,
          liveKey,
          keys: [liveKey]
        } : song
      )
    }));
    this.broadcastSetlistSubject.next(this.normalize({ ...live, sections: sections2 }));
  }
  commit(map) {
    this.setlistsSubject.next(map);
    this.recomputeActiveSetlist();
    this.setlistsLocalSubject.next(map);
  }
  recomputeActiveSetlist() {
    const activeId = this.activeSetlistIdSubject.value;
    const active = activeId ? this.setlistsSubject.value[activeId] : null;
    this.activeSetlistSubject.next(active ?? this.emptySetlist());
  }
  normalize(raw) {
    const sourceSections = raw.sections ?? (raw.songs?.length ? [
      {
        id: `${raw.id}_section`,
        name: "Setlist",
        songs: raw.songs
      }
    ] : []);
    const sections2 = sourceSections.map((section) => ({
      ...section,
      songs: (section.songs ?? []).map((song, index) => {
        const plannedKey = song.plannedKey ?? song.keys?.[0] ?? "C";
        const liveKey = song.liveKey ?? song.keys?.[0] ?? plannedKey;
        return {
          ...song,
          entryId: song.entryId ?? `${raw.id}_${section.id}_${song.id}_${index}`,
          plannedKey,
          liveKey,
          keys: [liveKey],
          kind: song.kind ?? "song",
          steps: song.steps ?? (song.structure ?? []).map((label, i) => ({
            id: `${song.entryId ?? song.id}_step_${i}`,
            label,
            instruction: "",
            keyAction: "keep"
          })),
          structure: song.structure ?? []
        };
      })
    }));
    return {
      ...raw,
      date: new Date(raw.date),
      sections: sections2,
      songs: sections2.flatMap((section) => section.songs)
    };
  }
  emptySetlist() {
    return {
      id: "",
      name: "",
      date: /* @__PURE__ */ new Date(),
      sections: [],
      songs: []
    };
  }
  generateId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_` + Math.random().toString(36).slice(2, 8);
  }
};
SongService = __decorateClass([
  Injectable2({
    providedIn: "root"
  })
], SongService);

// tests/service-regression.ts
var checks = 0;
var check = (label, test) => {
  test();
  checks++;
  console.log("PASS", label);
};
var messages = new MessageService();
var songs = new SongService(messages);
var cues = [];
messages.messagesLocal$.subscribe((m) => cues.push(m));
var id = songs.createFromTemplate("Sunday", "sunday");
var list = songs.snapshot().setlist;
var saved;
songs.setlists$.subscribe((map) => saved = map);
var sections = saved[id].sections;
var worship = sections[1].id;
var minister = sections[2].id;
check(
  "Template has sections and exactly one minister prayer",
  () => assert.deepEqual(
    sections.map((s) => s.songs.length),
    [0, 0, 1]
  )
);
songs.addSong(id, worship, {
  title: "Opening",
  key: "C",
  notes: "Mellow throughout",
  structure: ["Verse 1", "Chorus"]
});
songs.addSong(id, worship, { title: "Second", key: "C" });
songs.addSong(id, worship, { title: "Different", key: "D" });
songs.addSong(id, minister, { title: "Invitation", key: "F" });
var opening = saved[id].songs[0].entryId;
songs.updateSong(id, opening, {
  steps: [
    { id: "v1", label: "Verse 1", instruction: "Build", keyAction: "up" },
    { id: "v2", label: "Chorus", instruction: "Mellow", keyAction: "keep" }
  ]
});
songs.setBroadcastSetlist(id);
check(
  "Broadcast starts first song",
  () => assert.equal(songs.activeEntryId, opening)
);
songs.transposeCurrent(1);
check(
  "Linked transpose stops at first different key",
  () => assert.deepEqual(
    songs.snapshot().setlist.songs.slice(0, 3).map((s) => s.liveKey),
    ["C#", "C#", "D"]
  )
);
songs.setDirectKey("C");
check(
  "Direct key only changes current entry",
  () => assert.equal(songs.snapshot().setlist.songs[1].liveKey, "C#")
);
var before = cues.length;
songs.setDirectKey("C");
check("Same key flashes again", () => assert.equal(cues.length, before + 1));
songs.activateStep("v1");
check("Step transposes and selects instruction", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(messages.getCurrentSongState().stepInstruction, "Build");
});
var stepCueCount = cues.length;
songs.activateStep("v1");
check("Repeat step flashes but does not transpose twice", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(cues.length, stepCueCount + 1);
});
songs.activateStep("v2");
songs.activateStep("v1");
check(
  "Returning to step in same song visit does not compound transpose",
  () => assert.equal(messages.getCurrentSongState().currentKey, "C#")
);
var remoteMessages = new MessageService();
var remoteSongs = new SongService(remoteMessages);
var outbound = 0;
remoteSongs.liveLocal$.subscribe(() => outbound++);
remoteMessages.messagesLocal$.subscribe(() => outbound++);
remoteSongs.setSetlistsFromRemote(JSON.parse(JSON.stringify(saved)));
remoteSongs.ingestLive(JSON.parse(JSON.stringify(songs.snapshot())));
check("Remote hydration never echoes changes", () => assert.equal(outbound, 0));
remoteSongs.activateStep("v1");
check(
  "Step deduplication survives reconnect",
  () => assert.equal(remoteMessages.getCurrentSongState().currentKey, "C#")
);
songs.updateSong(id, opening, { title: "Draft title", notes: "Draft notes" });
check(
  "Draft edits do not leak to broadcast",
  () => assert.equal(songs.snapshot().setlist.songs[0].title, "Opening")
);
songs.setBroadcastSetlist(id);
check("Apply changes retains current song and live key", () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(messages.getCurrentSongState().song?.title, "Draft title");
});
songs.leaveSetlist();
songs.setDirectKey("G");
check("Leave retains place; free key does not overwrite saved song", () => {
  assert.equal(songs.snapshot().setlist.id, "");
  assert.equal(saved[id].songs[0].liveKey, "C#");
  assert.ok(songs.suspended);
});
songs.resumeSetlist();
check("Resume restores last position and live snapshot", () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
});
songs.activateStep("v1");
check(
  "Resume retains applied relative actions",
  () => assert.equal(messages.getCurrentSongState().currentKey, "C#")
);
var prayer = saved[id].sections[2].songs[0].entryId;
songs.selectEntry(prayer);
check("Prayer uses following song key without advancing service item", () => {
  assert.equal(songs.activeEntryId, prayer);
  assert.equal(messages.getCurrentSongState().currentKey, "F");
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(songs.getNextSong()?.title, "Invitation");
});
songs.setNext(opening);
check("Prayer key follows a changed Up Next override", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
});
songs.setNext(null);
check("Clearing the override restores the natural prayer accompaniment", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "F");
});
check(
  "Minister prayer turns yellow",
  () => assert.equal(songs.invitation$.value.stage, "prepare")
);
songs.holdInvitation();
songs.nextEntry();
check("Technical hold masks come stage until explicit continuation", () => {
  assert.equal(songs.invitation$.value.stage, "come");
  assert.equal(songs.invitation$.value.hold, true);
});
songs.continueInvitation();
check(
  "Leader cannot continue unresolved hold",
  () => assert.equal(songs.invitation$.value.hold, true)
);
songs.resolveInvitationIssue();
check(
  "Resolved issue remains held",
  () => assert.equal(songs.invitation$.value.hold, true)
);
songs.continueInvitation();
check("Explicit continue restores come stage", () => {
  assert.equal(songs.invitation$.value.hold, false);
  assert.equal(songs.invitation$.value.stage, "come");
});
songs.previousEntry();
check(
  "Backward song navigation does not retract invitation",
  () => assert.equal(songs.invitation$.value.stage, "come")
);
songs.resetInvitation();
songs.removeSong(id, prayer);
songs.setBroadcastSetlist(id);
songs.selectEntry(saved[id].sections[2].songs[0].entryId);
check(
  "Removed prayer permits direct green invitation",
  () => assert.equal(songs.invitation$.value.stage, "come")
);
songs.saveTemplate("My outline", id);
var template = Object.values(songs.templates$.value)[0];
check(
  "Custom template stores sections only",
  () => assert.ok(template.sections.every((s) => !("songs" in s)))
);
var nextId = songs.createFromTemplate("Next week", template.id);
check(
  "New template instance inserts minister prayer",
  () => assert.equal(saved[nextId].sections[2].songs[0].kind, "prayer")
);
songs.shareSetlistWithProjection(id);
songs.finishService();
check("End clears live and suspended state; keeps saved setlists", () => {
  assert.equal(songs.snapshot().setlist.id, "");
  assert.equal(songs.suspended, null);
  assert.ok(saved[id]);
  assert.equal(songs.invitation$.value.stage, "waiting");
});
songs.prayerNow();
check("Unplanned prayer retains live key and has no pretend song", () => {
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(messages.getCurrentSongState().song, null);
});
console.log(`${checks} regression checks passed`);
