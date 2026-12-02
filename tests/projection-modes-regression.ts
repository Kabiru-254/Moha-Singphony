import '@angular/compiler';
import assert from 'node:assert/strict';
import {
  subtitlePages,
  subtitleWidth,
  projectionSlides,
  projectionOptions,
} from '../src/app/projection/projection-model';
import { Song, MessageService } from '../src/app/services/message.service';
import { SongService } from '../src/app/services/song.service';
import { reduceProjection } from '../src/app/projection/projection-reducer';
import {
  projectionShortcut,
  ProjectionControlService,
} from '../src/app/projection/projection-control.service';
import {
  outputText,
  outputFingerprint,
  ProjectionDisplayService,
} from '../src/app/projection/projection-display.service';
let checks = 0;
async function check(label: string, test: () => void | Promise<void>) {
  await test();
  checks++;
  console.log('PASS', label);
}
const lyrics =
  'First complete line\nSecond complete line\nThird complete line\nFourth complete line\nFifth complete line';
await check(
  'Whole original lines stay together in two-line subtitle pages',
  () => {
    assert.deepEqual(
      subtitlePages(lyrics).map((p) => p.text),
      [
        'First complete line\nSecond complete line',
        'Third complete line\nFourth complete line',
        'Fifth complete line',
      ],
    );
    assert.deepEqual(
      subtitlePages(lyrics).map((p) => p.wordOffset),
      [0, 6, 12],
    );
  },
);
await check(
  'Long English and Swahili lines fit the fixed frame without losing or splitting words',
  () => {
    for (const text of [
      'Great is Thy faithfulness, morning by morning new mercies I see; all I have needed Thy hand hath provided. '.repeat(
        5,
      ),
      'Yesu Mwokozi wangu, nina furaha moyoni. Twakusifu kwa rehema zako na upendo wako milele. '.repeat(
        5,
      ),
    ]) {
      const pages = subtitlePages(text);
      assert.ok(pages.length > 1);
      assert.equal(
        pages
          .map((p) => p.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
        text.trim(),
      );
      for (const page of pages) {
        assert.ok(page.text.split('\n').length <= 2);
        for (const line of page.text.split('\n'))
          assert.ok(subtitleWidth(line) <= 1728);
      }
    }
  },
);
await check(
  'An unusually long unbroken word remains intact; empty lyrics have no pages',
  () => {
    const word = 'Longword'.repeat(100);
    assert.equal(subtitlePages(word)[0].text, word);
    assert.deepEqual(subtitlePages('  \n '), []);
  },
);
const song: Song = {
  id: 10,
  title: 'Mode test',
  keys: ['C'],
  tempo: 0,
  structure: [],
  lyrics:
    'Verse 1\n' + lyrics + '\n\nChorus\nSing together\n\nVerse 2\nFinal line',
  steps: [
    { id: 'v1', label: 'Verse 1', keyAction: 'up', instruction: 'Build' },
    { id: 'c', label: 'Chorus', keyAction: 'keep', instruction: 'Together' },
  ],
};
const messages = new MessageService(),
  songs = new SongService(messages);
let cues = 0;
messages.messagesLocal$.subscribe(() => cues++);
songs.broadcastCatalogueSong(song, 'C');
const token = songs.snapshot().current.playbackId!;
songs.setProjectionOptions({ layout: 'subtitles', background: 'green' });
const slides = projectionSlides(song, 'subtitles');
songs.projectSlide(token, slides[0].id);
await check(
  'First subtitle page applies the stanza instruction and transpose',
  () => {
    assert.equal(songs.snapshot().current.currentKey, 'C#');
    assert.equal(songs.snapshot().current.projection?.part, 1);
  },
);
const before = cues;
songs.projectSlide(token, slides[1].id);
songs.projectSlide(token, slides[2].id);
await check(
  'Moving forward/back within a stanza sends no extra musical cues',
  () => {
    songs.projectSlide(token, slides[1].id);
    assert.equal(cues, before);
    assert.equal(songs.snapshot().current.currentKey, 'C#');
  },
);
await check(
  'Layout switching retains stanza and subtitle position without musical commands',
  () => {
    songs.setProjectionOptions({ layout: 'full', background: 'green' });
    assert.equal(songs.snapshot().current.projection?.text, lyrics);
    songs.setProjectionOptions({ layout: 'subtitles', background: 'green' });
    assert.equal(songs.snapshot().current.projection?.id, slides[1].id);
    assert.equal(cues, before);
    assert.equal(songs.snapshot().current.currentKey, 'C#');
  },
);
await check(
  'Hide/Show and background changes preserve position and produce background-only blank',
  () => {
    songs.blankProjection(token, true);
    assert.equal(outputText(songs.snapshot().current), '');
    songs.setProjectionOptions({ layout: 'full', background: 'transparent' });
    songs.setProjectionOptions({ layout: 'subtitles', background: 'blue' });
    assert.equal(outputText(songs.snapshot().current), '');
    songs.blankProjection(token, false);
    assert.equal(songs.snapshot().current.projection?.id, slides[1].id);
    assert.equal(outputText(songs.snapshot().current), slides[1].text);
    assert.equal(cues, before);
  },
);
await check(
  'Explicitly reselecting the same page resends instructions without relative retransposition',
  () => {
    songs.projectSlide(token, slides[1].id);
    assert.equal(cues, before + 1);
    assert.equal(songs.snapshot().current.currentKey, 'C#');
  },
);
await check('Chorus occurrences remain distinct in subtitle order', () => {
  const choruses = slides.filter((s) => s.label === 'Chorus');
  assert.equal(choruses.length, 2);
  assert.notEqual(choruses[0].stanzaId, choruses[1].stanzaId);
});
await check(
  'Settings survive Stop song; no-song and prayer outputs are blank',
  () => {
    const current = songs.snapshot().current;
    assert.equal(outputText({ ...current, isPrayer: true }), '');
    songs.stopSong();
    assert.equal(outputText(songs.snapshot().current), '');
    assert.deepEqual(songs.snapshot().projectionOptions, {
      layout: 'subtitles',
      background: 'blue',
    });
  },
);
await check(
  'Reducer accepts output settings without a song and preserves unrelated room data',
  () => {
    const result = reduceProjection(
      { unrelated: { keep: true } },
      {
        kind: 'options',
        playbackId: '',
        options: { layout: 'subtitles', background: 'green' },
      },
    )!;
    assert.deepEqual(result.room.live.projectionOptions, {
      layout: 'subtitles',
      background: 'green',
    });
    assert.equal(result.room.unrelated.keep, true);
    assert.equal(result.room.live.current.song, null);
    assert.equal(result.cues.length, 0);
  },
);
await check(
  'Reducer validates slide IDs against the current layout and rejects old-layout commands',
  () => {
    songs.broadcastCatalogueSong(song, 'D');
    const room = { live: songs.snapshot() };
    const playbackId = songs.snapshot().current.playbackId!;
    assert.equal(
      reduceProjection(room, {
        kind: 'slide',
        playbackId,
        slideId: projectionSlides(song)[0].id,
      }),
      null,
    );
    const selected = reduceProjection(room, {
      kind: 'slide',
      playbackId,
      slideId: slides[0].id,
    })!;
    assert.equal(selected.room.live.current.currentKey, 'D#');
    const advanced = reduceProjection(selected.room, {
      kind: 'slide',
      playbackId,
      slideId: slides[1].id,
    })!;
    assert.equal(advanced.cues.length, 0);
    assert.equal(advanced.room.live.current.currentKey, 'D#');
  },
);
await check(
  'Output fingerprints change for visible content, blanking and backgrounds',
  () => {
    const state = messages.getCurrentSongState(),
      options = projectionOptions();
    const a = outputFingerprint(state, options);
    assert.notEqual(
      a,
      outputFingerprint(state, { ...options, background: 'green' }),
    );
    assert.equal(
      a,
      outputFingerprint(JSON.parse(JSON.stringify(state)), options),
    );
  },
);
const key = (key: string, extra: any = {}) =>
  ({
    key,
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    target: null,
    ...extra,
  }) as KeyboardEvent;
await check(
  'Arrow/Page keys, Space and B navigate; modifiers, repeats and text inputs do not',
  () => {
    assert.equal(projectionShortcut(key('ArrowRight')), 'next');
    assert.equal(projectionShortcut(key('PageUp')), 'previous');
    assert.equal(projectionShortcut(key(' ')), 'next');
    assert.equal(projectionShortcut(key('b')), 'blank');
    assert.equal(projectionShortcut(key('ArrowRight', { repeat: true })), null);
    assert.equal(
      projectionShortcut(key('ArrowRight', { ctrlKey: true })),
      null,
    );
    assert.equal(
      projectionShortcut(
        key('ArrowRight', { target: { closest: () => ({}) } }),
      ),
      null,
    );
    assert.equal(projectionShortcut(key('Escape')), null);
  },
);
await check(
  'Pending/failed projection updates are not reported as completed',
  async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => (resolve = r));
    const realtime: any = { canSend: true, project: () => pending };
    const view: any = { live: songs.snapshot(), stage: () => 'test', settle: () => {}, cancel: () => {} };
    const c = new ProjectionControlService(messages, songs, realtime, view);
    const first = c.options(projectionOptions());
    assert.equal(c.busy(), true);
    assert.equal(await c.options(projectionOptions()), false);
    resolve();
    assert.equal(await first, true);
    assert.equal(c.busy(), false);
    realtime.project = async () => {
      throw new Error('Disconnected');
    };
    assert.equal(await c.options(projectionOptions()), false);
    assert.match(c.error(), /Disconnected/);
  },
);

// Browser API boundaries with controlled mocks; physical HDMI/fullscreen still need device tests.
const priorWindow = (globalThis as any).window;
const events = new EventTarget();
const internal = {
  left: 0,
  top: 0,
  width: 1920,
  height: 1080,
  isInternal: true,
  label: 'Laptop',
};
const external = {
  left: 1920,
  top: 0,
  width: 1920,
  height: 1080,
  isInternal: false,
  label: 'HDMI',
};
const details = Object.assign(new EventTarget(), {
  screens: [internal, external],
  currentScreen: internal,
});
let opened: any;
let fullscreenScreen: any;
const output: any = {
  closed: false,
  document: {
    documentElement: {
      requestFullscreen: async (options: any) => {
        fullscreenScreen = options.screen;
      },
    },
  },
  postMessage: () => {},
};
(globalThis as any).window = {
  location: { origin: 'https://musify.test' },
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  getScreenDetails: async () => details,
  open: (...args: any[]) => {
    opened = args;
    return output;
  },
};
const display = new ProjectionDisplayService({ room: () => 'church' } as any);
try {
  await check(
    'Display setup selects external output and passes placement geometry to popup',
    async () => {
      await display.check();
      assert.equal(display.selectedIndex, 1);
      display.openExternal();
      assert.match(opened[0], /projection-output\?room=church/);
      assert.match(opened[2], /left=1920/);
      await display.fullscreenOutput();
      assert.equal(fullscreenScreen, external);
    },
  );
  await check(
    'Removing the external display prompts Extend without claiming Duplicate detection',
    () => {
      details.screens = [internal];
      details.dispatchEvent(new Event('screenschange'));
      assert.equal(display.selectedIndex, -1);
      assert.match(display.notice(), /No separate display detected/);
    },
  );
  await check(
    'Permission denial and missing browser APIs have explicit manual fallbacks',
    async () => {
      (globalThis as any).window.getScreenDetails = async () => {
        throw new Error('Denied');
      };
      await display.check();
      assert.match(display.notice(), /not granted/);
      delete (globalThis as any).window.getScreenDetails;
      await display.check();
      assert.match(display.notice(), /unavailable/);
    },
  );
  await check(
    'Blocked popup is reported without a false output-ready status',
    () => {
      (globalThis as any).window.open = () => null;
      display.openManual();
      assert.match(display.notice(), /blocked/);
      assert.equal(display.hasWindow, false);
    },
  );
} finally {
  display.ngOnDestroy();
  (globalThis as any).window = priorWindow;
}
console.log(`${checks} projection modes checks passed`);
