import { ProjectionOptions, projectionSlides, projectionOptions } from './projection-model';
import { activeProjectionSelection } from './projection-state';
import { Message, MessageService, Song, CurrentSongState } from '../services/message.service';
import { SongService } from '../services/song.service';
export type ProjectionAction = { playbackId: string } & (
  | { kind: 'select-song'; song: Song; selectionId: string }
  | { kind: 'follow' }
  | { kind: 'options'; options: ProjectionOptions }
  | { kind: 'slide'; slideId: string }
  | { kind: 'blank'; blank: boolean }
  | { kind: 'lyrics'; lyrics: string }
);
// Pure reducer: transaction retries and local visual previews never emit side effects.
export function reduceProjection(
  room: any,
  action: ProjectionAction,
): { room: any; cues: Message[] } | null {
  room = room || {};
  const messages = new MessageService();
  const songs = new SongService(messages);
  songs.setSetlistsFromRemote(room.setlists ?? {});
  songs.ingestLive(room.live ? structuredClone(room.live) : null);
  const live = songs.snapshot();
  const selection = activeProjectionSelection(live);
  if (action.kind === 'select-song') {
    if ((live.current.playbackId || '') !== action.playbackId || live.ended || live.current.isPrayer ||
        !action.selectionId || !action.song?.title || !action.song.lyrics || action.song.lyrics.length > 50000) return null;
    const first = projectionSlides(action.song, projectionOptions(live.projectionOptions).layout)[0];
    if (!first) return null;
    const state: CurrentSongState = {
      song: structuredClone(action.song), playbackId: action.selectionId,
      currentKey: '', tempo: 0, isPlaying: true, isPrayer: false,
      projection: { ...first, blank: false }, activeStepId: null, stepInstruction: '',
    };
    return { room: { ...room, live: { ...live, projectionSelection: {
      basePlaybackId: live.current.playbackId || null, state,
    } } }, cues: [] };
  }
  if (action.kind === 'follow') {
    if (action.playbackId !== (selection?.state.playbackId || live.current.playbackId || '')) return null;
    return { room: { ...room, live: { ...live, projectionSelection: null } }, cues: [] };
  }
  const current = selection?.state || live.current;
  if (action.kind !== 'options' && (!current.song || current.playbackId !== action.playbackId)) return null;
  // A separately selected projection song never changes the band or saved arrangements.
  if (selection) {
    songs.ingestLive({ ...live, setlist: { id: '', name: '', date: new Date(), sections: [], songs: [] },
      current, activeEntryId: null, appliedSteps: [], projectionSelection: null });
  }
  let lists: any = room.setlists ?? {};
  songs.setlistsLocal$.subscribe((value) => (lists = value));
  const cues: Message[] = [];
  messages.messagesLocal$.subscribe((cue) => cues.push(cue));
  const accepted = action.kind === 'options' ? songs.setProjectionOptions(action.options)
    : action.kind === 'slide' ? songs.projectSlide(action.playbackId, action.slideId)
    : action.kind === 'blank' ? songs.blankProjection(action.playbackId, action.blank)
    : songs.setProjectionLyrics(action.playbackId, action.lyrics);
  if (!accepted) return null;
  const after = songs.snapshot();
  // Keep the leader's held frame in the chosen layout too, so Follow leader
  // cannot expose a full stanza through the two-line subtitle renderer.
  const leaderLive = selection && action.kind === 'options'
    ? reduceProjection({ ...room, live: { ...live, projectionSelection: null } }, action)!.room.live
    : live;
  return {
    room: JSON.parse(JSON.stringify(selection ? { ...room, live: { ...leaderLive,
      projectionOptions: after.projectionOptions,
      projectionSelection: { ...selection, state: after.current },
    } } : { ...room, live: after, setlists: lists })),
    cues: selection ? [] : cues,
  };
}

// Settings, blanking, independent lyrics, and pages within an already-entered
// stanza can commit just /live. Stanza changes with musical side effects must
// still atomically update the room's saved setlist keys.
export function reduceProjectionLive(live: any, action: ProjectionAction): any | null {
  if (action.kind === 'lyrics' && !live?.projectionSelection) return null;
  const next = reduceProjection({ live }, action);
  if (!next || next.cues.length || Object.keys(next.room.setlists || {}).length) return null;
  return next.room.live;
}
