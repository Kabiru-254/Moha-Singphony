import * as x from "./pptx.js";
import S from "./pptx.js";
class h extends Error {
  constructor(t, e, n) {
    super(e), this.code = t, this.cause = n, this.name = "PptxError";
  }
}
let f = null, l;
async function g(s) {
  return f ? (s !== void 0 && s !== l && console.warn(
    "[pptx-wasm] the WASM module is already loaded; the new `wasm` source is ignored"
  ), f) : (l = s, f = (async () => {
    try {
      return await S(s === void 0 ? void 0 : { module_or_path: s }), x;
    } catch (t) {
      throw f = null, l = void 0, new h(
        "wasm-load-failed",
        `could not load the pptx-wasm WASM module: ${t instanceof Error ? t.message : String(t)}`,
        t
      );
    }
  })(), f);
}
function I() {
  return f !== null;
}
async function $() {
  return (await g()).version();
}
let F;
class p {
  #t;
  #i;
  #e = !1;
  /** Image ids currently being decoded, so a re-render does not start a second decode. */
  #s = /* @__PURE__ */ new Set();
  /** Fonts already handed to `document.fonts.load()`. */
  #a = /* @__PURE__ */ new Set();
  #o = [];
  #r = /* @__PURE__ */ new Set();
  static {
    F = (t, e) => t.#e || !t.#n(e) ? null : t.#t;
  }
  constructor(t, e) {
    this.#t = t, this.#i = e;
  }
  /** Opens a presentation from a URL, `File`/`Blob`, or raw bytes. */
  static async open(t, e = {}) {
    const n = await g(e.wasm), i = await A(t, e.signal);
    let r;
    try {
      r = new n.Presentation(i);
    } catch (a) {
      throw new h(
        B(a, "corrupt"),
        `could not open the presentation: ${w(a)}`,
        a
      );
    }
    const o = {
      slideCount: r.slideCount(),
      width: r.slideWidth(),
      height: r.slideHeight(),
      slides: u(r.slideIndex(), []),
      embeddedFonts: u(r.embeddedFonts(), [])
    }, d = new p(r, o);
    return e.useEmbeddedFonts !== !1 && o.embeddedFonts.length > 0 && await d.#l().catch((a) => {
      console.warn("[pptx-wasm] embedded fonts could not be installed", a);
    }), d;
  }
  /**
   * Subscribes to "the assets a frame was missing have arrived".
   *
   * Images decode asynchronously, so the first frame of a slide with pictures draws
   * without them. Rather than have callers guess a delay and redraw on a timer, this
   * fires once the outstanding decodes for a slide have finished. Returns an
   * unsubscribe function.
   */
  onAssetsReady(t) {
    return this.#r.add(t), () => this.#r.delete(t);
  }
  /**
   * How many images are still decoding.
   *
   * Zero does not mean a slide is fully drawn — it means nothing is outstanding. Test
   * harnesses use it to know when a frame is final; application code should prefer
   * {@link Presentation.onAssetsReady}.
   */
  pendingAssetCount() {
    return this.#s.size;
  }
  #d() {
    for (const t of this.#r)
      try {
        t();
      } catch (e) {
        console.warn("[pptx-wasm] an onAssetsReady listener threw", e);
      }
  }
  get info() {
    return this.#i;
  }
  get slideCount() {
    return this.#i.slideCount;
  }
  /** Slide size in points. */
  get slideSize() {
    return { width: this.#i.width, height: this.#i.height };
  }
  /**
   * Lays a slide out without drawing it.
   *
   * Worth calling on the next and previous slides after a navigation: layout is the
   * expensive half, and doing it ahead of time is what makes arrow-key navigation feel
   * instant rather than merely fast.
   */
  prepare(t) {
    if (!(this.#e || !this.#n(t)))
      try {
        this.#t.prepare(t);
      } catch {
      }
  }
  /**
   * Draws a slide into a canvas.
   *
   * Resolves once the slide is drawn *with everything that was ready*. Images and fonts
   * that were not decoded yet are fetched, and the caller is told to draw again via the
   * returned `complete` flag — a viewer typically renders once for the layout and once
   * more when the assets arrive, rather than blocking on them.
   */
  async render(t, e, n = {}) {
    if (this.#e) throw new h("destroyed", "presentation has been destroyed");
    if (!this.#n(t))
      throw new h(
        "slide-out-of-range",
        `slide ${t} is out of range (0..${this.slideCount - 1})`
      );
    const i = n.width ?? e.clientWidth ?? e.width, r = n.height ?? e.clientHeight ?? e.height, o = n.dpr ?? (typeof window < "u" ? window.devicePixelRatio : 1) ?? 1, d = Math.max(1, Math.round(i * o)), a = Math.max(1, Math.round(r * o));
    e.width !== d && (e.width = d), e.height !== a && (e.height = a);
    const c = e.getContext("2d");
    if (!c) throw new h("no-canvas-context", "could not get a 2D context from the canvas");
    await this.#h(t);
    const b = this.#c(t);
    try {
      this.#t.renderSlide(
        t,
        c,
        i,
        r,
        o,
        n.fit ?? "contain",
        n.zoom ?? 1,
        n.panX ?? 0,
        n.panY ?? 0
      );
    } catch (m) {
      throw new h(
        "render-failed",
        `could not render slide ${t}: ${w(m)}`,
        m
      );
    }
    return { complete: b.length === 0 };
  }
  /** A slide's text, in draw order. For search, selection and accessibility. */
  text(t) {
    return this.#e || !this.#n(t) ? "" : this.#t.slideText(t);
  }
  /** Speaker notes for a slide. */
  notes(t) {
    return this.#e || !this.#n(t) ? "" : this.#t.slideNotes(t);
  }
  /**
   * Where the text is on a slide, in device pixels, for building a selectable layer.
   *
   * The positions come from the same walk the renderer uses, so a run culled from the
   * canvas is absent here too — the overlay can never offer selectable text where
   * nothing was painted.
   *
   * Pass the same options you passed to {@link render}, or the boxes will not line up.
   */
  textLayer(t, e = {}) {
    if (this.#e || !this.#n(t)) return [];
    const n = e.width ?? this.slideSize.width, i = e.height ?? this.slideSize.height, r = e.dpr ?? (globalThis.devicePixelRatio || 1), o = this.#t.textLayer(
      t,
      n,
      i,
      r,
      e.fit ?? "contain",
      e.zoom ?? 1
    );
    try {
      return JSON.parse(o);
    } catch {
      return [];
    }
  }
  /**
   * Finds `query` on one slide, with the rectangles to highlight each occurrence.
   *
   * Pass the same options you passed to {@link render}, or the boxes will not line up.
   * Matches are positioned by the same walk that painted the glyphs, so a highlight
   * cannot land where the text is not.
   *
   * A phrase is not matched across a line break: the words are not adjacent on screen,
   * and boxing them as one would cover the unrelated text between them.
   */
  searchSlide(t, e, n = {}) {
    if (this.#e || !this.#n(t) || !e) return [];
    const i = n.width ?? this.slideSize.width, r = n.height ?? this.slideSize.height, o = n.dpr ?? (globalThis.devicePixelRatio || 1), d = this.#t.searchSlide(
      t,
      e,
      n.caseSensitive ?? !1,
      i,
      r,
      o,
      n.fit ?? "contain",
      n.zoom ?? 1
    );
    try {
      return JSON.parse(d);
    } catch {
      return [];
    }
  }
  /**
   * Which slides contain `query`, and how many times.
   *
   * Cheaper than {@link searchSlide} per slide — it compares text and never asks for
   * rectangles — but it still lays out every slide it has not seen, so on a large deck
   * the first call is the expensive one. Use it to drive a result list, then ask
   * {@link searchSlide} for boxes only on the slide actually being shown.
   */
  findSlides(t, e = {}) {
    if (this.#e || !t) return [];
    const n = e.caseSensitive ? t : t.toLowerCase(), i = [];
    for (let r = 0; r < this.slideCount; r += 1) {
      const o = this.text(r), d = e.caseSensitive ? o : o.toLowerCase();
      let a = 0, c = d.indexOf(n);
      for (; c !== -1; )
        a += 1, c = d.indexOf(n, c + n.length);
      a > 0 && i.push({ index: r, count: a });
    }
    return i;
  }
  /** Drops cached layouts. Rebuilt on demand. */
  evict() {
    this.#e || this.#t.evictLayouts();
  }
  /** Frees the WASM-side presentation and uninstalls any embedded fonts. */
  destroy() {
    if (!this.#e) {
      this.#e = !0;
      for (const t of this.#o)
        try {
          document.fonts.delete(t);
        } catch {
        }
      this.#o = [], this.#r.clear(), this.#t.free();
    }
  }
  #n(t) {
    return Number.isInteger(t) && t >= 0 && t < this.slideCount;
  }
  /**
   * Waits for the faces a slide draws with.
   *
   * `fillText` against a face the browser has not loaded silently substitutes it, and the
   * result looks exactly like a layout bug — so this is awaited before the first frame
   * rather than treated as an optimisation.
   */
  async #h(t) {
    if (typeof document > "u" || !document.fonts) return;
    const n = u(this.#t.fontsNeeded(t), []).filter((i) => !this.#a.has(i));
    if (n.length !== 0) {
      for (const i of n) this.#a.add(i);
      await Promise.all(
        n.map(
          (i) => (
            // A face that is genuinely unavailable rejects; the fallback chain in the font
            // spec already covers that case, so it is not an error.
            document.fonts.load(i).catch(() => {
            })
          )
        )
      );
    }
  }
  /**
   * Kicks off decoding for a slide's images.
   *
   * Returns the ids that were not ready. Decoding is deliberately not awaited: a slide
   * that is mostly text should appear immediately rather than after its photographs.
   */
  #c(t) {
    const e = this.#t.pendingImages(t);
    if (!e) return [];
    const n = e.split(",").map((i) => Number.parseInt(i, 10)).filter((i) => Number.isInteger(i) && !this.#s.has(i));
    for (const i of n)
      this.#s.add(i), this.#f(i);
    return n;
  }
  async #f(t) {
    try {
      const e = this.#t.imageBytes(t), n = this.#t.imageMime(t);
      if (!e) {
        this.#t.markImageFailed(t);
        return;
      }
      if (n === "image/x-emf" || n === "image/x-wmf") {
        this.#t.markImageFailed(t);
        return;
      }
      const i = new Blob([y(e)], { type: n }), r = await v(i);
      if (this.#e) return;
      this.#t.setImage(t, r);
    } catch (e) {
      console.warn(`[pptx-wasm] image ${t} could not be decoded`, e), this.#e || this.#t.markImageFailed(t);
    } finally {
      this.#s.delete(t), this.#s.size === 0 && !this.#e && this.#d();
    }
  }
  async #l() {
    if (!(typeof document > "u" || !document.fonts || !("FontFace" in globalThis)))
      for (const t of this.#i.embeddedFonts)
        for (const e of t.variants) {
          const n = this.#t.embeddedFontBytes(e.rel);
          if (n)
            try {
              const i = new FontFace(t.typeface, y(n), {
                weight: e.bold ? "700" : "400",
                style: e.italic ? "italic" : "normal"
              });
              await i.load(), document.fonts.add(i), this.#o.push(i);
            } catch (i) {
              console.warn(`[pptx-wasm] embedded font ${t.typeface} could not be used`, i);
            }
        }
  }
}
function y(s) {
  const t = new ArrayBuffer(s.byteLength);
  return new Uint8Array(t).set(s), t;
}
async function v(s) {
  if (typeof createImageBitmap == "function" && s.type !== "image/svg+xml")
    try {
      return await createImageBitmap(s);
    } catch {
    }
  const t = URL.createObjectURL(s);
  try {
    const e = new Image();
    return e.decoding = "sync", await new Promise((n, i) => {
      e.onload = () => n(), e.onerror = () => i(new Error("image failed to load")), e.src = t;
    }), typeof e.decode == "function" && await e.decode().catch(() => {
    }), e;
  } finally {
    URL.revokeObjectURL(t);
  }
}
async function A(s, t) {
  if (s instanceof Uint8Array) return s;
  if (s instanceof ArrayBuffer) return new Uint8Array(s);
  if (typeof Blob < "u" && s instanceof Blob)
    return new Uint8Array(await s.arrayBuffer());
  if (typeof s == "string") {
    let e;
    try {
      e = await fetch(s, { signal: t });
    } catch (n) {
      const i = n instanceof DOMException && n.name === "AbortError";
      throw new h(
        i ? "aborted" : "fetch-failed",
        `could not fetch ${s}: ${w(n)}`,
        n
      );
    }
    if (!e.ok)
      throw new h(
        "fetch-failed",
        `could not fetch ${s}: ${e.status} ${e.statusText}`
      );
    return new Uint8Array(await e.arrayBuffer());
  }
  throw new h("invalid-source", "src must be a URL, File, Blob, ArrayBuffer or Uint8Array");
}
function u(s, t) {
  try {
    return JSON.parse(s);
  } catch {
    return t;
  }
}
function B(s, t) {
  const e = s?.code;
  return typeof e == "string" ? e : t;
}
function w(s) {
  return typeof s == "string" ? s : s instanceof Error ? s.message : String(s);
}
export {
  h as P,
  p as a,
  I as b,
  F as c,
  g as i,
  $ as w
};
//# sourceMappingURL=presentation-CSJK6uS3.js.map
