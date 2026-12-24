import type { LiveServiceSnapshot, SetlistSong } from '../services/song.service';
import { Message, RecipientRole } from '../services/message.service';
import { cuePriority, cueText } from '../services/cue-inbox.service';
import { projectionProgress } from './projection-model';

// Private siblings of publicDisplay. No catalogue, lyrics or service history.
export function bandCue(message: Message, at: unknown) {
  if (message.sender === RecipientRole.MUSICIAN ||
      !message.recipients?.some(r => r === RecipientRole.MUSICIAN || r === RecipientRole.ALL)) return null;
  return {
    id: message.id, at, text: cueText(message), sender: message.sender,
    label: message.leaderName || message.sender, type: message.type,
    priority: cuePriority(message, RecipientRole.MUSICIAN),
  };
}

export function bandDisplay(live: LiveServiceSnapshot, cues: Message[] = [], at?: unknown) {
  if (!live?.current || live.ended) return { ended: true };
  const c = live.current;
  const song = c.song as SetlistSong | null;
  const entries = live.setlist?.songs || [];
  const index = entries.findIndex(s => s.entryId === (live.activeEntryId ?? song?.entryId));
  const next = live.nextOverride ? entries.find(s => s.entryId === live.nextOverride) : entries[index + 1];
  const steps = song?.steps || [];
  const whole = steps.filter(s => /^(whole|entire) song$/i.test(s.label.trim())).map(s => s.instruction);
  const step = steps.find(s => s.id === c.activeStepId);
  const notes = [...new Set([song?.notes, ...whole].map(x => x?.trim()).filter(Boolean))];
  const direction = (step?.instruction || c.stepInstruction || '').trim();
  return {
    key: c.currentKey || '', title: song?.title || '', section: c.currentSection || '',
    position: c.isPrayer ? '' : projectionProgress(song, c.projection, live.projectionOptions?.layout).position,
    notes: notes.join('\n'), direction: notes.includes(direction) ? '' : direction,
    prayer: !!c.isPrayer, endingAt: live.endingAt ?? null,
    next: next?.title || '', nextKey: next?.kind === 'prayer' ? '' : next?.liveKey || '',
    cues: cues.map(m => bandCue(m, at)).filter(Boolean),
  };
}
