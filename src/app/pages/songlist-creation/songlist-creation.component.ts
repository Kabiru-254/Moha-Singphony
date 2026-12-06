import { CatalogueService } from '../../catalogue/catalogue.service';
import { SongPickerService } from '../../catalogue/song-picker.service';
import { LeaderProfileComponent } from '../../catalogue/leader-profile.component';
import { ConfirmationService } from '../../shared/confirmation/confirmation.service';
import { A11yModule } from '@angular/cdk/a11y';
import {
  SongStep,
  SongArrangementEntry,
} from '../../services/message.service';
import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { parseLyrics } from '../../catalogue/catalogue-model';
import {
  songSequence,
} from '../../projection/projection-model';
import {
  DragDropModule,
  CdkDragDrop,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { RealtimeSyncService } from '../../services/realtime-sync.service';
import { inject } from '@angular/core';
import { Overlay } from '@angular/cdk/overlay';
import { ScrollingModule } from '@angular/cdk/scrolling';

import {
  MUSICAL_KEYS,
  Setlist,
  SetlistSection,
  SetlistSong,
  SongService,
} from '../../services/song.service';

interface SongForm {
  title: string;
  key: string;
  notes: string;
  structure: string;
  steps: SongStep[];
  kind: 'song' | 'prayer';
  lyrics: string;
  arrangement: SongArrangementEntry[] | null;
}

@Component({
  selector: 'app-songlist-creation',
  standalone: true,
  imports: [
    CommonModule,
    A11yModule,
    FormsModule,
    RouterLink,
    LeaderProfileComponent,
    DragDropModule,
    ScrollingModule
  ],
  templateUrl: './songlist-creation.component.html',
  styleUrl: './songlist-creation.component.css',
})
export class SonglistCreationComponent implements OnInit, OnDestroy {
  readonly keys = [...MUSICAL_KEYS];

  setlists: Setlist[] = [];
  active: Setlist | null = null;
  broadcastId: string | null = null;
  arrangementError = '';
  automaticArrangement: SongArrangementEntry[] = [];
  openArrangementId: string | null = null;

  newTitle = '';
  templateId = 'sunday';
  templateName = '';
  addingSection: string | null = null;
  newSectionName = '';

  songDrafts: Record<string, SongForm> = {};

  editingEntry: string | null = null;
  editDraft: SongForm = this.emptySongForm();

  notice = '';
  saving = false;

  private readonly subscriptions = new Subscription();
  private readonly editorScrollLock =
    inject(Overlay).scrollStrategies.block();

  constructor(
    public catalogue: CatalogueService,
    private picker: SongPickerService,
    private confirmation: ConfirmationService,
    public songs: SongService,
    public realtime: RealtimeSyncService,
  ) {}

  ngOnInit(): void {
    this.subscriptions.add(
      this.songs.setlists$.subscribe((map) => {
        this.setlists = Object.values(map).sort(
          (a, b) => b.date.getTime() - a.date.getTime(),
        );
      }),
    );

    this.subscriptions.add(
      this.songs.setlist$.subscribe((setlist) => {
        // Form bindings must not mutate the service's objects.
        this.active = setlist.id ? structuredClone(setlist) : null;
      }),
    );

    this.subscriptions.add(
      this.songs.broadcastSetlistId$.subscribe((id) => {
        this.broadcastId = id;
      }),
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.editorScrollLock.disable();
  }

  get editingLiveEntry(): boolean {
    if (
      !this.active ||
      !this.editingEntry ||
      this.broadcastId !== this.active.id
    ) {
      return false;
    }

    return this.songs
      .snapshot()
      .setlist.songs.some((song) => song.entryId === this.editingEntry);
  }

  async addCatalogueSong(section: SetlistSection): Promise<void> {
    if (!this.active || !this.realtime.canSend) return;
    const id = this.active.id;
    const selected = await this.picker.open('setlist');
    if (!selected || !this.realtime.canSend || this.active?.id !== id) return;
    if (!this.active.sections.some((s) => s.id === section.id)) return;
    this.songs.addSong(id, section.id, {
      title: selected.song.title,
      key: selected.key,
      notes: selected.song.notes,
      structure: selected.song.structure,
      catalogueSong: selected.song,
    });
    this.notice =
      'Song added. Its key and arrangement can be edited for this setlist.';
  }

  editorOpen = false;
  openEditor(): void {
    this.editorOpen = true;
    requestAnimationFrame(() => {
      document
        .querySelector('.setlists-page main')
        ?.scrollIntoView({ block: 'start' });
    });
  }
  backToLists(): void {
    this.editorOpen = false;
    window.scrollTo({ top: 0 });
  }
  async share(): Promise<void> {
    if (!this.active || !this.realtime.canSend || !this.saveDetails()) return;
    if (this.songs.shareSetlistWithProjection(this.active.id))
      await this.confirmSave('Shared with projection for preparation.');
  }
  createSetlist(): void {
    if (!this.realtime.canSend || !this.newTitle.trim()) {
      return;
    }

    this.songs.createFromTemplate(this.newTitle.trim(), this.templateId);

    this.openEditor();
    this.newTitle = '';
    this.editingEntry = null;
    this.notice = '';
  }

  select(setlist: Setlist): void {
    this.openEditor();
    this.songs.setActiveSetlist(setlist.id);
    this.editingEntry = null;
    this.newSectionName = '';
    this.notice = '';
  }

  lyricsForStep(label: string): string {
    const song = this.active?.songs.find(
      (item) => item.entryId === this.editingEntry,
    );

    if (!song?.lyrics) return '';

    const normalize = (value: string) =>
      value.trim().toLowerCase().replace(/[:.]$/, '');

    return parseLyrics(song.lyrics).find(
      (block) => normalize(block.label) === normalize(label),
    )?.text || '';
  }

  saveDetails(): boolean {
    if (!this.active || !this.realtime.canSend) {
      return false;
    }

    const name = this.active.name.trim();

    if (!name) {
      this.notice = 'Enter a setlist title.';
      return false;
    }

    this.songs.updateSetlist(this.active.id, {
      name,
      date: new Date(this.active.date),
    });

    return true;
  }

  updateDate(event: Event): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    const value = (event.target as HTMLInputElement).value;

    if (!value) {
      return;
    }

    const date = new Date(`${value}T12:00:00`);

    if (!Number.isFinite(date.getTime())) {
      return;
    }

    this.songs.updateSetlist(this.active.id, { date });
  }

  async save(): Promise<void> {
    if (!this.saveDetails()) {
      return;
    }

    await this.confirmSave('Setlist saved.');
  }

  async broadcast(): Promise<void> {
    if (!this.catalogue.activeLeader()) {
      this.notice = 'Choose who is leading before broadcasting.';
      return;
    }
    if (
      !this.active?.songs.length ||
      !this.realtime.canSend ||
      !this.saveDetails()
    ) {
      return;
    }

    const applying = this.broadcastId === this.active.id;

    this.songs.setBroadcastSetlist(this.active.id);

    await this.confirmSave(
      applying ? 'Live changes applied.' : 'Setlist is broadcasting.',
    );
  }

  async deleteSetlist(list: Setlist | null = this.active): Promise<void> {
    if (!list || !this.realtime.canSend) return;
    const id = list.id;
    if (
      !(await this.confirmation.ask({
        title: 'Delete setlist?',
        message: `Delete “${list.name}”?${this.broadcastId === id ? ' Its live broadcast will also stop.' : ''} This cannot be undone.`,
        action: 'Delete setlist',
      }))
    )
      return;
    if (!this.realtime.canSend) return;
    const deletingActive = this.active?.id === id;
    this.songs.deleteSetlist(id);
    if (deletingActive) {
      this.editingEntry = null;
      this.editorOpen = false;
    }
    await this.confirmSave('Setlist deleted.');
  }

  addSection(): void {
    if (!this.active || !this.realtime.canSend || !this.newSectionName.trim()) {
      return;
    }

    this.songs.addSection(this.active.id, this.newSectionName.trim());

    this.newSectionName = '';
    this.notice = '';
  }

  renameSection(section: SetlistSection, event: Event): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    const input = event.target as HTMLInputElement;
    const name = input.value.trim();

    if (!name) {
      input.value = section.name;
      return;
    }

    this.songs.renameSection(this.active.id, section.id, name);

    this.notice = '';
  }

  async removeSection(section: SetlistSection): Promise<void> {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    const id = this.active.id;
    if (
      !(await this.confirmation.ask({
        title: 'Remove section?',
        message: `“${section.name}” and all its songs and prayers will be removed.`,
        action: 'Remove section',
      }))
    ) {
      return;
    }

    if (!this.realtime.canSend || this.active?.id !== id) return;
    this.songs.removeSection(id, section.id);
    this.editingEntry = null;
    this.notice = '';
  }

  moveSection(section: SetlistSection, direction: -1 | 1): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    this.songs.moveSection(this.active.id, section.id, direction);

    this.notice = '';
  }

  draft(sectionId: string): SongForm {
    return (this.songDrafts[sectionId] ??= this.emptySongForm());
  }

  addSong(section: SetlistSection): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    const draft = this.draft(section.id);

    if (!draft.title.trim()) {
      return;
    }

    this.songs.addSong(this.active.id, section.id, {
      title: draft.title.trim(),
      key: draft.key,
      notes: draft.notes,
      structure: this.parseStructure(draft.structure),
    });

    this.songDrafts[section.id] = this.emptySongForm();
    this.addingSection = null;
    this.notice = '';
  }

  editSong(song: SetlistSong): void {
    this.arrangementError = '';
    this.editingEntry = song.entryId;

    this.editDraft = {
      title: song.title,
      key: song.liveKey,
      notes: song.notes || '',
      structure: song.structure.join(', '),
      steps: structuredClone(song.steps ?? []),
      kind: song.kind ?? 'song',
      lyrics: song.lyrics || '',
      arrangement: Array.isArray(song.arrangement)
        ? structuredClone(song.arrangement)
        : null,
    };
    this.automaticArrangement = songSequence({
      ...song,
      arrangement: null,
    }).map((entry) => ({
      id: crypto.randomUUID(),
      blockId: entry.block.id,
    }));

    this.openArrangementId = null;
    this.editorScrollLock.enable();
  }

  saveSongEdit(): void {
    if (
      !this.active ||
      !this.editingEntry ||
      !this.realtime.canSend ||
      !this.editDraft.title.trim()
    ) {
      return;
    }

    this.arrangementError = '';

    const arrangement = this.editDraft.arrangement;

    if (this.editDraft.kind !== 'prayer' && arrangement !== null) {
      const available = new Set(
        this.arrangementBlocks.map((block) => block.id),
      );

      const ids = new Set(
        arrangement.map((entry) => entry.id),
      );

      if (
        !arrangement.length ||
        ids.size !== arrangement.length ||
        arrangement.some(
          (entry) => !entry.id || !available.has(entry.blockId),
        )
      ) {
        this.arrangementError =
          'Add at least one valid section, or use automatic order.';
        return;
      }
    }

    this.songs.updateSong(this.active.id, this.editingEntry, {
      title: this.editDraft.title.trim(),
      notes: this.editDraft.notes.trim(),
      structure: this.editDraft.steps
        .map((step) => step.label.trim())
        .filter(Boolean),
      steps: this.editDraft.steps
        .map((step) => ({
          ...step,
          label: step.label.trim(),
          instruction: step.instruction.trim(),
        }))
        .filter((step) => !!step.label),
      arrangement:
        this.editDraft.kind === 'prayer'
          ? null
          : structuredClone(this.editDraft.arrangement),

      // Existing broadcast keys are changed through Live controls.
      // New or non-broadcast entries may be edited here.
      ...(!this.editingLiveEntry
        ? {
            plannedKey: this.editDraft.key,
            liveKey: this.editDraft.key,
          }
        : {}),
    });

    this.cancelSongEdit();

    this.notice =
      this.broadcastId === this.active.id
        ? 'Arrangement saved. Apply live changes to update the broadcast.'
        : 'Arrangement saved.';
  }

  cancelSongEdit(): void {
    this.editingEntry = null;
    this.openArrangementId = null;
    this.editorScrollLock.disable();
  }

  removeSong(entryId: string): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    this.songs.removeSong(this.active.id, entryId);

    if (this.editingEntry === entryId) {
      this.editingEntry = null;
    }

    this.notice = '';
  }

  moveSong(section: SetlistSection, entryId: string, direction: -1 | 1): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    this.songs.moveSong(this.active.id, section.id, entryId, direction);

    this.notice = '';
  }

  moveTo(entryId: string, sectionId: string): void {
    if (!this.active || !this.realtime.canSend) {
      return;
    }

    this.songs.moveSongToSection(this.active.id, entryId, sectionId);

    this.notice = '';
  }

  saveTemplate(): void {
    if (!this.active || !this.templateName.trim() || !this.realtime.canSend)
      return;
    this.songs.saveTemplate(this.templateName, this.active.id);
    this.templateName = '';
    void this.confirmSave(
      'Section template saved. Songs are not copied into templates.',
    );
  }

  addStep(): void {
    this.editDraft.steps.push({
      id:
        'step_' +
        Date.now().toString(36) +
        Math.random().toString(36).slice(2, 6),
      label: '',
      instruction: '',
      keyAction: 'keep',
      key: 'C',
    });
  }
  moveStep(index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (target < 0 || target >= this.editDraft.steps.length) return;
    [this.editDraft.steps[index], this.editDraft.steps[target]] = [
      this.editDraft.steps[target],
      this.editDraft.steps[index],
    ];
  }
  purpose(section: SetlistSection, event: Event): void {
    if (!this.active || !this.realtime.canSend) return;
    this.songs.setSectionPurpose(
      this.active.id,
      section.id,
      (event.target as HTMLSelectElement).value as 'normal' | 'minister',
    );
  }
  prayer(section: SetlistSection): void {
    if (this.active && this.realtime.canSend)
      this.songs.addPrayer(this.active.id, section.id);
  }
  leave(): void {
    if (this.realtime.canSend) this.songs.leaveSetlist();
  }

  trackSetlist(_: number, setlist: Setlist): string {
    return setlist.id;
  }

  trackSection(_: number, section: SetlistSection): string {
    return section.id;
  }

  trackSong(_: number, song: SetlistSong): string {
    return song.entryId;
  }

  private async confirmSave(successText: string): Promise<void> {
    this.saving = true;
    this.notice = 'Saving…';

    try {
      await this.realtime.flush();
      this.notice = successText;
    } catch {
      this.notice = 'Save failed. Keep this window open and use Retry save.';
    } finally {
      this.saving = false;
    }
  }

  private emptySongForm(): SongForm {
    return {
      title: '',
      key: 'C',
      notes: '',
      structure: '',
      steps: [],
      kind: 'song',
      lyrics: '',
      arrangement: null,
    };
  }

  private parseStructure(value: string): string[] {
    return value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }

  get arrangementBlocks() {
    return parseLyrics(this.editDraft.lyrics);
  }

  arrangementLabel(blockId: string): string {
    return this.arrangementBlocks.find(
      (block) => block.id === blockId,
    )?.label || 'Missing section';
  }

  get arrangementRows(): SongArrangementEntry[] {
    return this.editDraft.arrangement ??
      this.automaticArrangement;
  }

  useCustomArrangement(): void {
    if (this.editDraft.arrangement !== null) return;

    this.editDraft.arrangement = structuredClone(
      this.automaticArrangement,
    );

    this.arrangementError = '';
  }

  useAutomaticArrangement(): void {
    this.editDraft.arrangement = null;
    this.openArrangementId = null;
    this.arrangementError = '';
  }

  dropArrangement(
    event: CdkDragDrop<SongArrangementEntry[]>,
  ): void {
    if (event.previousIndex === event.currentIndex) return;

    this.useCustomArrangement();

    moveItemInArray(
      this.editDraft.arrangement!,
      event.previousIndex,
      event.currentIndex,
    );
  }

  addArrangementPart(blockId: string): void {
    if (
      !this.arrangementBlocks.some(
        (block) => block.id === blockId,
      )
    ) {
      return;
    }

    this.useCustomArrangement();

    this.editDraft.arrangement!.push({
      id: crypto.randomUUID(),
      blockId,
    });

    this.arrangementError = '';
  }

  repeatArrangementPart(index: number): void {
    this.useCustomArrangement();

    const arrangement = this.editDraft.arrangement!;
    const entry = arrangement[index];

    if (!entry) return;

    arrangement.splice(index + 1, 0, {
      id: crypto.randomUUID(),
      blockId: entry.blockId,
    });
  }

  moveArrangementPart(
    index: number,
    direction: -1 | 1,
  ): void {
    const target = index + direction;

    if (
      target < 0 ||
      target >= this.arrangementRows.length
    ) {
      return;
    }

    this.useCustomArrangement();

    moveItemInArray(
      this.editDraft.arrangement!,
      index,
      target,
    );
  }

  removeArrangementPart(index: number): void {
    this.useCustomArrangement();

    const removed = this.editDraft.arrangement!.splice(
      index,
      1,
    )[0];

    if (removed?.id === this.openArrangementId) {
      this.openArrangementId = null;
    }
  }

  arrangementStep(blockId: string): SongStep | undefined {
    const label = this.arrangementLabel(blockId);

    const normalize = (value: string) =>
      value.trim().toLowerCase().replace(/[:.]$/, '');

    return this.editDraft.steps.find(
      (step) => normalize(step.label) === normalize(label),
    );
  }

  toggleArrangementDirections(
    entry: SongArrangementEntry,
  ): void {
    if (this.openArrangementId === entry.id) {
      this.openArrangementId = null;
      return;
    }

    if (!this.arrangementStep(entry.blockId)) {
      this.editDraft.steps.push({
        id: `step_${crypto.randomUUID()}`,
        label: this.arrangementLabel(entry.blockId),
        instruction: '',
        keyAction: 'keep',
        key: this.editDraft.key,
      });
    }

    this.openArrangementId = entry.id;
  }

  arrangementLyrics(blockId: string): string {
    return this.arrangementBlocks.find(
      (block) => block.id === blockId,
    )?.text || '';
  }

  trackArrangementPart(
    _index: number,
    entry: SongArrangementEntry,
  ): string {
    return entry.id;
  }

}
