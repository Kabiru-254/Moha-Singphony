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
export function projectionState(live: LiveServiceSnapshot): CurrentSongState {
  return activeProjectionSelection(live)?.state || live.current;
}
