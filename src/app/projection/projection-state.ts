import type { CurrentSongState } from '../services/message.service';
import type { LiveServiceSnapshot } from '../services/song.service';
export interface ProjectionSelection {
  basePlaybackId: string | null;
  state: CurrentSongState;
}
export function activeProjectionSelection(live: LiveServiceSnapshot): ProjectionSelection | null {
  const selection = live.projectionSelection;
  return selection && (selection.basePlaybackId || null) === (live.current.playbackId || null)
    && !live.ended && !live.current.isPrayer ? selection : null;
}
// Visibility belongs to the output, not a particular song or slide.
// Older rooms only recorded it on the active slide.
export function lyricsHidden(live: LiveServiceSnapshot): boolean {
  const state = activeProjectionSelection(live)?.state ?? live.current;
  return live.projectionHidden ?? !!state.projection?.blank;
}

export function projectionState(live: LiveServiceSnapshot): CurrentSongState {
  const state = activeProjectionSelection(live)?.state ?? live.current;
  const slide = state.projection;
  const blank = live.projectionHidden;
  if (!slide || blank == null || slide.blank === blank) return state;
  return { ...state, projection: { ...slide, blank } };
}
export interface ProjectionSelection {
  basePlaybackId: string | null;
  state: CurrentSongState;

  // Keep the previous output visible until projection accepts
  // the newly selected song from the leader.
  awaitingLeader?: boolean;
}

export function audienceState(live: LiveServiceSnapshot): CurrentSongState {
  const state = projectionState(live);
  if(live.desk?.deck && !live.ended){
    return {...state,song:null,projection:null,isPrayer:false,deckSlide:live.desk.deck,
      scripture:undefined,scriptureHidden:lyricsHidden(live)};
  }
  if (!live.desk?.bible || live.ended) return state;
  return {...state, song: null, projection: null, isPrayer: false,
    scripture: live.desk.bible, scriptureHidden: lyricsHidden(live)};
}
