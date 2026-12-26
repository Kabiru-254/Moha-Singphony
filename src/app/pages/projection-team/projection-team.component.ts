import { SlidesPanelComponent } from '../../projection/slides-panel.component';
import { MessagePanelComponent } from '../../projection/message-panel.component';
import { BiblePanelComponent } from '../../projection/bible-panel.component';
import { CustomSongDialog } from '../../catalogue/custom-song-dialog';
import { ProjectionViewService } from '../../projection/projection-view.service';
import { activeProjectionSelection, lyricsHidden, projectionState } from '../../projection/projection-state';
import {
  Component,
  HostListener,
  ViewChild,
  ElementRef,
  OnDestroy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { combineLatest, map } from 'rxjs';
import { LyricCanvasComponent } from '../../projection/lyric-canvas.component';
import {
  projectionSlides,
  ProjectionSlide,
  IdleMode,
  ProjectionLayout,
  ProjectionBackground,
} from '../../projection/projection-model';
import { ProjectionControlService } from '../../projection/projection-control.service';
import {
  ProjectionDisplayService,
  outputText,
  outputFingerprint,
} from '../../projection/projection-display.service';
import { RealtimeSyncService } from '../../services/realtime-sync.service';
import { SongPickerService } from '../../catalogue/song-picker.service';
import { MessageService, RecipientRole } from '../../services/message.service';
import { SetlistSong, SongService } from '../../services/song.service';
import { TeamConsoleComponent } from '../../shared/team-console/team-console.component';
@Component({
  selector: 'app-projection-team',
  standalone: true,
  imports: [SlidesPanelComponent,MessagePanelComponent,BiblePanelComponent,
    CommonModule,
    FormsModule,
    TeamConsoleComponent,
    LyricCanvasComponent,
  ],
  templateUrl: './projection-team.component.html',
  styleUrl: './projection-team.component.css',
})
export class ProjectionTeamComponent implements OnDestroy {
  readonly role = RecipientRole.PROJECTION_TEAM;
  readonly allowedRecipients = [
    RecipientRole.SONG_LEADER,
    RecipientRole.DEACON,
    RecipientRole.SOUND_TEAM,
  ];
  readonly vm$;
  tab:'song'|'bible'|'message'|'slides'='song';
  bibleOpened=false;
  switchTab(tab:typeof this.tab){
    if (this.tab==='slides') this.slidesPanel?.leaveTab();
    if (this.tab==='message') this.messagePanel?.leaveTab();
    if (this.tab==='bible') this.bible?.cancelJump();
    this.tab=tab;
    if(tab==='bible')this.bibleOpened=true;
    if(tab==='message')this.messageOpened=true;
    if(tab==='slides')this.slidesOpened=true;
    setTimeout(()=>{
      if(this.tab!==tab)return;
      const input=(tab==='bible'?this.bible:tab==='message'?this.messagePanel:tab==='slides'?this.slidesPanel:undefined)?.search?.nativeElement;
      if(input){input.focus({preventScroll:true});input.select();}
    });
  }
  slidesOpened=false;
  @ViewChild(SlidesPanelComponent) slidesPanel?:SlidesPanelComponent;
  messageOpened=false;
  @ViewChild(MessagePanelComponent) messagePanel?:MessagePanelComponent;
  @ViewChild(BiblePanelComponent) bible?:BiblePanelComponent;
  @HostListener('window:message',['$event'])
  outputKey(event: MessageEvent){
    if(event.origin!==location.origin || !this.display.isOutput(event.source) ||
       event.data?.type!=='musify-output-key' || !this.control.owns)return;
    this.onKey(new KeyboardEvent('keydown',{key:event.data.key}));
  }
  @ViewChild('presenter') presenter?: ElementRef<HTMLElement>;
  @ViewChild('projectionControls') projectionControls?: ElementRef<HTMLElement>;
  lyricDraft = '';
  lyricTitle = '';
  savedCopy = '';
  editingLyrics = false;
  private lyricPlaybackId = '';
  get busy() {
    return this.control.busy();
  }
  get projectionError() {
    return this.control.error();
  }
  focusProjectionControls(): void {
    this.projectionControls?.nativeElement.focus({
      preventScroll: true,
    });
  }
  editLyrics() {
    const state = projectionState(this.view.live);
    this.lyricDraft = state.song?.lyrics ?? '';
    this.lyricTitle = state.song?.title ?? '';
    this.savedCopy = '';
    this.lyricPlaybackId = state.playbackId ?? '';
    this.editingLyrics = true;
  }
  async saveCopy() {
    const result = await this.newSong.addSong({ title: this.lyricTitle, lyrics: this.lyricDraft });
    if (result) {
      this.savedCopy = (result.created ? 'Saved' : 'Already saved') +
        ' in Custom Additions · ' + result.song.songNo + '. Live lyrics unchanged.';
    }
  }
  async saveLyrics() {
    if (!this.lyricPlaybackId) return;
    if (
      await this.control.send({
        kind: 'lyrics',
        playbackId: this.lyricPlaybackId,
        lyrics: this.lyricDraft,
      })
    )
      this.editingLyrics = false;
  }
  show(slide: ProjectionSlide) {
    return this.control.show(slide);
  }
  move(direction: -1 | 1) {
    this.control.move(direction);
  }
  blank() {
    this.control.blank();
  }
  setIdle(idle: IdleMode, welcome?: string): void {
    const options = this.view.live.projectionOptions;
    if (!options) return;
    void this.control.options({
      ...options,
      idle,
      welcome: welcome === undefined ? options.welcome : welcome.trim().slice(0, 100),
    });
  }
  setLayout(layout: ProjectionLayout) {
    void this.control.options({
      ...this.view.live.projectionOptions!,
      layout,
    });
  }
  setBackground(background: ProjectionBackground) {
    void this.control.options({
      ...this.view.live.projectionOptions!,
      background,
    });
  }
  index(slides: ProjectionSlide[]) {
    return slides.findIndex(
      (s) => s.id === projectionState(this.view.live).projection?.id,
    );
  }
  async fullscreenHere() {
    const element = this.presenter?.nativeElement;
    if (!element) return;
    this.display.presentingHere.set(true);
    element.style.display = 'block';
    try {
      await element.requestFullscreen({ navigationUI: 'hide' });
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
    } catch {
      this.display.presentingHere.set(false);
      element.style.removeProperty('display');
      this.control.error.set(
        'Couldn’t open full screen. Try the lyrics window.',
      );
    }
  }
  @HostListener('document:fullscreenchange') fullscreenChanged() {
    if (document.fullscreenElement !== this.presenter?.nativeElement) {
      this.display.presentingHere.set(false);
      this.presenter?.nativeElement.style.removeProperty('display');
    }
  }
  @HostListener('document:keydown', ['$event']) onKey(event: KeyboardEvent) {
    const target=event.target as HTMLElement|null;
    if(event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.metaKey ||
       event.ctrlKey || event.shiftKey || target?.isContentEditable ||
       target?.closest('input,select,textarea,[role="textbox"],[role="dialog"],[contenteditable],[data-projection-shortcuts="off"]') ||
       document.querySelector('.cdk-overlay-pane,dialog[open],[aria-modal="true"]'))return;
    if(event.key.toLowerCase()==='b'){
      if(this.control.owns)this.control.key(event);
      return;
    }
    if(this.tab!=='song'){
      if(['Enter',' '].includes(event.key) && target?.closest('button,summary,a'))return;
      if(this.tab==='slides')this.slidesPanel?.key(event);
      else if(this.tab==='message')this.messagePanel?.key(event);
      else this.bible?.key(event);
    }else if(this.control.onSong)this.control.key(event);
  }
  ngOnDestroy() {
    this.display.presentingHere.set(false);
  }
  instruction(slide: ProjectionSlide): string {
    if (activeProjectionSelection(this.view.live)) return '';

    const step = this.messages
      .getCurrentSongState()
      .song?.steps?.find((s) => s.id === slide.stepId);
    if (!step) return '';
    return [
      step.keyAction === 'set'
        ? 'Key ' + step.key
        : step.keyAction === 'up'
          ? '+1 semitone'
          : step.keyAction === 'down'
            ? '−1 semitone'
            : '',
      step.instruction,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  async projectCatalogueSong() {
    await this.picker.open('project', async (selected) => {
      this.editingLyrics = false;
      const accepted = await this.control.send({ kind: 'select-song', song: selected.song,
        selectionId: crypto.randomUUID(),
        playbackId: this.messages.getCurrentSongState().playbackId || '',
      });
      if (!accepted) throw new Error(this.control.error() || 'Projection did not start. Please try again.');
    });
  }

  followLeader(): void {
    this.editingLyrics = false;
    void this.control.projectLeaderSong();
  }
  constructor(
    public picker: SongPickerService,
    private readonly newSong: CustomSongDialog,
    public realtime: RealtimeSyncService,
    public songs: SongService,
    public messages: MessageService,
    public control: ProjectionControlService,
    public display: ProjectionDisplayService,
    public view: ProjectionViewService,
  ) {
    void this.display.detectIfAllowed();
    this.vm$ = combineLatest([
      songs.broadcastSetlist$,
      songs.projectionPreview$,
      messages.currentSong$,
      view.vm$,
    ]).pipe(
      map(([broadcast, preview, leaderCurrent, output]) => {
        const { current, options } = output;
        const live = broadcast.id ? broadcast : null;

        const currentEntry = leaderCurrent.song as SetlistSong | null;

        const selection = activeProjectionSelection(view.live);

        const leaderSlides = projectionSlides(
          leaderCurrent.song,
          options.layout,
        );

        const leaderSongReady =
          !leaderCurrent.isPrayer &&
          !!leaderCurrent.song &&
          (
            !!selection ||
            !leaderCurrent.projection
          );

        return {
          live,
          hidden: lyricsHidden(view.live),
          independent: !!selection && !selection.awaitingLeader,
          waitingLeader: !!selection?.awaitingLeader,
          leaderCurrent,
          leaderSongReady,
          leaderHasLyrics: leaderSlides.length > 0,
          current,
          slides: projectionSlides(current.song, options.layout),
          options,
          audience:output.audience,
          text: outputText(output.audience),
          fingerprint: outputFingerprint(output.audience, options),
          preview,
          currentId: live ? (currentEntry?.entryId ?? null) : null,
          nextId: live ? (songs.getNextSong()?.entryId ?? null) : null,
        };
      }),
    );
  }
}
