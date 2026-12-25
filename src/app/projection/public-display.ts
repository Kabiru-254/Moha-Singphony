import type { CurrentSongState } from '../services/message.service';
import type { LiveServiceSnapshot } from '../services/song.service';
import { projectionOptions, ProjectionOptions, projectionProgress } from './projection-model';
import { projectionState } from './projection-state';

export function idleMessage(state: CurrentSongState | null, options: ProjectionOptions): string {
  // A song may be selected for the musicians before anyone projects it.
  // Hidden lyrics and an unstarted slide both use the idle selection.
  if (!state || state.isPrayer || options.idle === 'blank') return '';
  if (state.song && state.projection?.text && !state.projection.blank) return '';
  return options.idle === 'welcome' ? options.welcome || 'Welcome' : 'Musify';
}

export function songReference(song: CurrentSongState['song']): string {
  return [
    song?.songNo != null ? 'No. ' + song.songNo : '',
    song?.bookTitle || '',
  ].filter(Boolean).join(' · ');
}

// Whitelist only what is visible on the display. Never copy the song, room,
// messages, notes, full lyrics, saved keys, or the rest of the arrangement.
export function displayFrame(live: LiveServiceSnapshot) {
  const options = projectionOptions(live.projectionOptions);
  const state = projectionState(live);
  const slide = state.projection;
  const base = { layout: options.layout, background: options.background };
  if(live.desk?.deck && !live.ended && !live.projectionHidden){
    return {...base,mode:'deck',text:live.desk.deck.image};
  }
  const scripture = live.desk?.bible;
  if ((scripture || live.desk?.deck) && !live.ended) {
    if (!live.projectionHidden && scripture?.message) return {
      ...base, mode:'message', title:scripture.title,
      text: JSON.stringify({message:scripture.message,lines:scripture.lines})
    };
    if (scripture && !live.projectionHidden) return {...base, mode:'bible', title:scripture.title, text:JSON.stringify(scripture.lines)};
    if (options.idle === 'blank') return {...base, mode:'blank'};
    return {...base, mode: options.idle || 'standby', text: options.idle === 'welcome' ? options.welcome || 'Welcome' : 'Musify'};
  }
  if (state.isPrayer) return { ...base, mode: 'blank' };
  const message = idleMessage(state, options);
  if (message) return { ...base, mode: options.idle || 'standby', text: message };
  if (live.ended || !state.song || !slide?.text || slide.blank) return { ...base, mode: 'blank' };
  const lyrics = { ...base, mode: 'lyrics', text: slide.text };
  if (options.layout === 'subtitles') return lyrics;
  return {
    ...lyrics,
    title: state.song.title || '',
    reference: songReference(state.song),
    indicator: projectionProgress(state.song, slide, 'full').indicator,
  };
}
