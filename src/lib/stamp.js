export const CANVAS_W = 1080;
export const CANVAS_H = 1350;

export const DEFAULT_FRAME = { zoom: 1, rotate: 0, flipX: false };

export const DEFAULT_TONE = { brightness: 100, contrast: 100, saturation: 100 };

export const DEFAULT_STATE = {
  shape: 0.75,
  size: 0.42,
  perf: 7,
  rotation: 0,
  paper: "#efe9dd",
  bg: "paper",
  cx: 0.5,
  cy: 0.5,
  frame: { ...DEFAULT_FRAME },
  tone: { ...DEFAULT_TONE },
  postmarks: [],
};

export const POSTMARK_DEFAULTS = {
  top: "AEROGRAMME",
  bottom: "AIR MAIL",
  line1: "NEW YORK, NY",
  line2: "12 AUG 1984",
  color: "#1f2933",
  opacity: 0.62,
  scale: 1,
  bars: false,
  rotation: -12,
  x: 0.68,
  y: 0.32,
};

/* ---------------------------------------------------------------- paper ---- */

let noiseTile = null;

function getNoiseTile() {
  if (noiseTile) return noiseTile;

  const nz = document.createElement("canvas");
  nz.width = nz.height = 200;
  const c = nz.getContext("2d");
  const d = c.createImageData(200, 200);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255;
    d.data[i + 3] = Math.random() * 22;
  }
  c.putImageData(d, 0, 0);
  c.fillStyle = "rgba(90,70,40,.22)";
  for (let i = 0; i < 35; i++) c.fillRect(Math.random() * 200, Math.random() * 200, 1, 1);

  noiseTile = nz;
  return nz;
}

const patternCache = new WeakMap();

function paperPattern(ctx) {
  let pat = patternCache.get(ctx);
  if (!pat) {
    pat = ctx.createPattern(getNoiseTile(), "repeat");
    patternCache.set(ctx, pat);
  }
  return pat;
}

function paintPaper(ctx, color, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = paperPattern(ctx);
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/* ---------------------------------------------------------------- sample --- */

export function createSampleImage() {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 1500;
  const g = c.getContext("2d");

  const grad = g.createLinearGradient(0, 0, 0, 1500);
  grad.addColorStop(0, "#19283c");
  grad.addColorStop(0.35, "#3b4863");
  grad.addColorStop(0.65, "#d47559");
  grad.addColorStop(0.85, "#eb9d6d");
  grad.addColorStop(1, "#fcd2a0");
  g.fillStyle = grad;
  g.fillRect(0, 0, 1200, 1500);

  const clouds = [
    [300, 800, 260, "rgba(242, 172, 133, 0.7)"],
    [650, 750, 320, "rgba(224, 131, 99, 0.8)"],
    [200, 600, 200, "rgba(255, 206, 168, 0.5)"],
    [900, 900, 280, "rgba(180, 85, 75, 0.6)"],
    [450, 950, 340, "rgba(60, 45, 65, 0.85)"],
    [100, 1100, 400, "rgba(35, 28, 45, 0.95)"],
    [850, 1150, 450, "rgba(25, 20, 35, 0.98)"],
  ];

  for (const [x, y, r, col] of clouds) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, "transparent");
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  return c;
}

/* -------------------------------------------------------------- geometry --- */

export function geometry(state, W = CANVAS_W, H = CANVAS_H) {
  let sw = W * state.size;
  let sh = sw / state.shape;
  if (sh > H * 0.6) {
    sh = H * 0.6;
    sw = sh * state.shape;
  }
  const r = (state.perf * W) / 680;
  const m = r + 8;
  const hx = m + sw / 2 + state.cx * (W - sw - 2 * m);
  const hy = m + sh / 2 + state.cy * (H - sh - 2 * m);
  return { W, H, sw, sh, r, m, hx, hy };
}

export const clampUnit = (v) => Math.min(1, Math.max(0, v));

export function clampCenter(state, px, py) {
  const g = geometry(state);
  return {
    cx: clampUnit((px - g.m - g.sw / 2) / (g.W - g.sw - 2 * g.m)),
    cy: clampUnit((py - g.m - g.sh / 2) / (g.H - g.sh - 2 * g.m)),
  };
}

/* ------------------------------------------------------------------- path -- */

/* corner grips in canvas space, matching what the preview paints */
export function cutHandles(state) {
  const g = geometry(state);
  const rad = (state.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x0 = g.hx - g.sw / 2;
  const y0 = g.hy - g.sh / 2;
  return [
    [x0, y0],
    [x0 + g.sw, y0],
    [x0 + g.sw, y0 + g.sh],
    [x0, y0 + g.sh],
  ].map(([x, y]) => {
    const dx = x - g.hx;
    const dy = y - g.hy;
    return { x: g.hx + dx * cos - dy * sin, y: g.hy + dx * sin + dy * cos };
  });
}

/*
 * The cut window is a rotated rectangle: a press counts as "on the window" only
 * inside it, so the rest of the photo is not a grab handle.
 */
export function hitsPiece(state, x, y) {
  const g = geometry(state);
  const rad = (state.rotation * Math.PI) / 180;
  const dx = x - g.hx;
  const dy = y - g.hy;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  return Math.abs(localX) <= g.sw / 2 && Math.abs(localY) <= g.sh / 2;
}

export function stampPath(x, y, w, h, r) {
  const p = new Path2D();
  const PI = Math.PI;

  const nx = Math.max(2, Math.round(w / (r * 3)));
  const ny = Math.max(2, Math.round(h / (r * 3)));
  const sx = w / nx;
  const sy = h / ny;

  p.moveTo(x, y);
  for (let i = 0; i < nx; i++) {
    const c = x + (i + 0.5) * sx;
    p.lineTo(c - r, y);
    p.arc(c, y, r, PI, 0, true);
  }
  p.lineTo(x + w, y);
  for (let i = 0; i < ny; i++) {
    const c = y + (i + 0.5) * sy;
    p.lineTo(x + w, c - r);
    p.arc(x + w, c, r, -PI / 2, PI / 2, true);
  }
  p.lineTo(x + w, y + h);
  for (let i = nx - 1; i >= 0; i--) {
    const c = x + (i + 0.5) * sx;
    p.lineTo(c + r, y + h);
    p.arc(c, y + h, r, 0, PI, true);
  }
  p.lineTo(x, y + h);
  for (let i = ny - 1; i >= 0; i--) {
    const c = y + (i + 0.5) * sy;
    p.lineTo(x, c + r);
    p.arc(x, c, r, PI / 2, -PI / 2, true);
  }
  p.closePath();
  return p;
}

/* -------------------------------------------------------------- postmark --- */

const PM_RADIUS = 0.15;

export function postmarkLayout(pm, W = CANVAS_W, H = CANVAS_H) {
  return {
    cx: (pm.x ?? 0.5) * W,
    cy: (pm.y ?? 0.5) * H,
    r: W * PM_RADIUS * (pm.scale ?? 1),
  };
}

function drawArcText(ctx, text, radius, centreAngle, direction, font, baseRot) {
  const chars = [...String(text || "").trim()];
  if (!chars.length) return;

  ctx.save();
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const step = Math.min(0.24, (Math.PI * 1.2) / chars.length);
  const start = centreAngle - (direction * step * (chars.length - 1)) / 2;

  chars.forEach((char, i) => {
    const a = start + direction * step * i;
    ctx.save();
    ctx.translate(Math.cos(a) * radius, Math.sin(a) * radius);
    ctx.rotate(a + baseRot);
    ctx.fillText(char, 0, 0);
    ctx.restore();
  });

  ctx.restore();
}

function drawPostmark(ctx, pm, W, H, { selected = false } = {}) {
  const { cx, cy, r } = postmarkLayout(pm, W, H);
  const ink = pm.color || POSTMARK_DEFAULTS.color;
  const alpha = pm.opacity ?? POSTMARK_DEFAULTS.opacity;
  const family = "'Plus Jakarta Sans', sans-serif";

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((pm.rotation ?? 0) * Math.PI) / 180);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "multiply";
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;

  ctx.lineWidth = Math.max(2, r * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = Math.max(1.5, r * 0.026);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.79, 0, Math.PI * 2);
  ctx.stroke();

  const arcFont = `700 ${Math.max(8, Math.round(r * 0.155))}px ${family}`;
  drawArcText(ctx, pm.top, r * 0.9, -Math.PI / 2, 1, arcFont, Math.PI / 2);
  drawArcText(ctx, pm.bottom, r * 0.9, Math.PI / 2, -1, arcFont, -Math.PI / 2);

  const line1 = String(pm.line1 || "").trim();
  const line2 = String(pm.line2 || "").trim();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (line1) {
    ctx.font = `700 ${Math.max(8, Math.round(r * 0.19))}px ${family}`;
    ctx.fillText(line1, 0, line2 ? -r * 0.17 : 0);
  }
  if (line2) {
    ctx.font = `600 ${Math.max(8, Math.round(r * 0.13))}px ${family}`;
    ctx.fillText(line2, 0, line1 ? r * 0.16 : 0);
  }
  if (line1 && line2) {
    ctx.lineWidth = Math.max(1, r * 0.018);
    ctx.beginPath();
    ctx.moveTo(-r * 0.32, -r * 0.02);
    ctx.lineTo(r * 0.32, -r * 0.02);
    ctx.stroke();
  }

  /* cancellation bars trailing the ring, the way a roller cancel looks */
  if (pm.bars) {
    /* start outside the ring so the bars never overlap its edge */
    const x0 = r * 1.32;
    const x1 = r * 2.78;
    const lines = 4;
    ctx.lineWidth = Math.max(2, r * 0.045);
    for (let i = 0; i < lines; i++) {
      const y = -r * 0.42 + (i * r * 0.84) / (lines - 1);
      ctx.beginPath();
      for (let step = 0; step <= 20; step++) {
        const t = step / 20;
        const x = x0 + (x1 - x0) * t;
        const wave = Math.sin(t * Math.PI * 4) * r * 0.045;
        if (step === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }
  }

  /* selection ring lives on the preview only, never in an export */
  if (selected) {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.setLineDash([Math.max(5, r * 0.13), Math.max(4, r * 0.1)]);
    ctx.lineWidth = Math.max(2, r * 0.03);
    ctx.strokeStyle = "#68c3a5";
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

/* ------------------------------------------------------------------ photo -- */

/* an empty string means "draw the photo untouched", which skips the filter pass */
function toneFilter(tone) {
  if (!tone) return "";
  const parts = [];
  const brightness = tone.brightness ?? 100;
  const contrast = tone.contrast ?? 100;
  const saturation = tone.saturation ?? 100;
  if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
  if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
  if (saturation !== 100) parts.push(`saturate(${saturation}%)`);
  return parts.join(" ");
}

function drawPhoto(ctx, image, shiftX, shiftY, state) {
  if (!image) return;
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;

  const frame = state.frame || DEFAULT_FRAME;
  const zoom = Math.max(0.2, frame.zoom ?? 1);
  const rad = ((frame.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));

  /* size the image so that, once rotated, it still covers the whole frame */
  const needW = CANVAS_W * cos + CANVAS_H * sin;
  const needH = CANVAS_W * sin + CANVAS_H * cos;
  const s = Math.max(needW / iw, needH / ih) * zoom;
  const filter = toneFilter(state.tone);

  ctx.save();
  if (filter) ctx.filter = filter;
  ctx.translate(shiftX + CANVAS_W / 2, shiftY + CANVAS_H / 2);
  ctx.rotate(rad);
  ctx.scale(frame.flipX ? -1 : 1, 1);
  ctx.drawImage(image, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
  ctx.restore();
}

/* ------------------------------------------------------------------ draw --- */

/* corner grips for the cut window: preview only, never in an export */
function drawHandles(ctx, x, y, w, h, W) {
  const s = Math.max(9, Math.round(W * 0.018));
  const radius = s * 0.32;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.5)";
  ctx.shadowBlur = s * 0.9;
  ctx.fillStyle = "#f8fbfa";
  ctx.strokeStyle = "rgba(18, 28, 26, .8)";
  ctx.lineWidth = Math.max(1.5, s * 0.15);
  for (const [cx, cy] of [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]) {
    const left = cx - s / 2;
    const top = cy - s / 2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(left, top, s, s, radius);
    else ctx.rect(left, top, s, s);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/*
 * The paper window with its two shadows, painted once into a sprite. Neither
 * shadow depends on where the window is, only on its size and shape, so a drag
 * that moves the cut reuses the same pixels instead of re-running two blurs over
 * the whole photo every frame.
 */
let windowCache = { key: "", canvas: null, pad: 0 };

function windowSprite(state, g) {
  const key = [g.sw.toFixed(2), g.sh.toFixed(2), g.r.toFixed(2), state.paper, state.rotation].join(
    "|",
  );
  if (windowCache.key === key) return windowCache;

  const pad = Math.ceil(g.W * 0.05);
  const w = Math.ceil(g.sw + pad * 2);
  const h = Math.ceil(g.sh + pad * 2);
  const sprite = document.createElement("canvas");
  sprite.width = w;
  sprite.height = h;
  const ctx = sprite.getContext("2d");
  const hole = stampPath(pad, pad, g.sw, g.sh, g.r);

  /* the shadow the paper throws onto the photo around the window */
  ctx.save();
  ctx.fillStyle = state.paper;
  ctx.shadowColor = "rgba(0,0,0,.45)";
  ctx.shadowBlur = g.W * 0.022;
  ctx.shadowOffsetY = g.W * 0.008;
  ctx.fill(hole);
  ctx.restore();

  /* the grain, then the soft inner shadow that seats the window into the print */
  ctx.save();
  ctx.clip(hole);
  ctx.fillStyle = paperPattern(ctx);
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "source-atop";
  ctx.filter = `blur(${Math.max(2, Math.round(g.W * 0.006))}px)`;
  ctx.strokeStyle = "rgba(0,0,0,.42)";
  ctx.lineWidth = Math.max(6, g.W * 0.02);
  ctx.stroke(hole);
  ctx.restore();

  windowCache = { key, canvas: sprite, pad };
  return windowCache;
}

/*
 * The photo layer only depends on the image, the framing and the tone, never on
 * where the window is, so a preview keeps the drawn frame and blits it 1:1 each
 * frame instead of scaling the upload again. Exports paint at their own scale and
 * never use this copy.
 */
const photoCache = new WeakMap();

function photoBase(state, image) {
  if (!image) return null;
  const frame = state.frame || DEFAULT_FRAME;
  const key = [
    CANVAS_W,
    CANVAS_H,
    frame.zoom ?? 1,
    frame.rotate ?? 0,
    frame.flipX ? 1 : 0,
    state.tone?.brightness ?? DEFAULT_TONE.brightness,
    state.tone?.contrast ?? DEFAULT_TONE.contrast,
    state.tone?.saturation ?? DEFAULT_TONE.saturation,
  ].join("|");

  const cached = photoCache.get(image);
  if (cached && cached.key === key) return cached.canvas;

  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  drawPhoto(canvas.getContext("2d"), image, 0, 0, state);
  photoCache.set(image, { key, canvas });
  return canvas;
}

/*
 * The cutout is the whole photo with a stamp-shaped window cut out of it: the
 * window is paper, so the pair reads as "stamp lifted off the print". Anything
 * that darkens the window (a black fill used only for its shadow) turns the
 * download into a black blob in viewers that ignore the fill rule, so the paper
 * is painted first and the shadows are drawn as strokes around it.
 *
 * With `pierce` the window is a real hole instead: the photo's alpha is cleared,
 * so the cutout can be dropped onto any background.
 */
function paintPhoto(
  ctx,
  state,
  image,
  { showHandles = false, pierce = false, cacheBase = false } = {},
) {
  const g = geometry(state);
  const { W, sw, sh, r } = g;
  const angleRad = (state.rotation * Math.PI) / 180;
  const hx0 = g.hx - sw / 2;
  const hy0 = g.hy - sh / 2;
  const base = cacheBase ? photoBase(state, image) : null;

  ctx.clearRect(0, 0, W, g.H);
  if (base) ctx.drawImage(base, 0, 0);
  else drawPhoto(ctx, image, 0, 0, state);

  ctx.save();
  ctx.translate(g.hx, g.hy);
  ctx.rotate(angleRad);
  ctx.translate(-g.hx, -g.hy);

  if (pierce) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.fill(stampPath(hx0, hy0, sw, sh, r));
  } else {
    const sprite = windowSprite(state, g);
    ctx.drawImage(sprite.canvas, hx0 - sprite.pad, hy0 - sprite.pad);
  }

  if (showHandles) drawHandles(ctx, hx0, hy0, sw, sh, W);

  ctx.restore();
}

function paintStamp(ctx, state, image, { selectedId = null, align = false } = {}) {
  const g = geometry(state);
  const { W, H, sw, sh, r } = g;
  const angleRad = (state.rotation * Math.PI) / 180;

  if (state.bg === "paper") {
    paintPaper(ctx, state.paper, 0, 0, W, H);
  } else {
    ctx.clearRect(0, 0, W, H);
  }

  /*
   * Aligned, the piece sits exactly where the cut window sits, so the stamp pane
   * and the photo pane below it line up: the stamp reads as lifted off the print.
   */
  const tx = align ? g.hx - sw / 2 : (W - sw) / 2;
  const ty = align ? g.hy - sh / 2 : (H - sh) / 2;
  const px = tx + sw / 2;
  const py = ty + sh / 2;
  const hx0 = g.hx - sw / 2;
  const hy0 = g.hy - sh / 2;
  const piece = stampPath(tx, ty, sw, sh, r);

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angleRad);
  ctx.translate(-px, -py);

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.45)";
  ctx.shadowBlur = W * 0.025;
  ctx.shadowOffsetY = W * 0.01;
  ctx.fillStyle = "#fff";
  ctx.fill(piece);
  ctx.restore();

  ctx.save();
  ctx.clip(piece);
  drawPhoto(ctx, image, tx - hx0, ty - hy0, state);
  ctx.restore();

  for (const pm of state.postmarks || []) {
    drawPostmark(ctx, pm, W, H, { selected: selectedId === pm.id });
  }

  ctx.restore();
}

export function renderStamp({
  photoCtx,
  stampCtx,
  state,
  image,
  selectedId = null,
  showHandles = false,
  pierce = false,
}) {
  /* the live preview blits the cached frame; an export always redraws */
  if (photoCtx) paintPhoto(photoCtx, state, image, { showHandles, pierce, cacheBase: true });
  if (stampCtx) paintStamp(stampCtx, state, image, { selectedId });
}

/* ---------------------------------------------------------------- export --- */

export function pieceBounds(state, { includePostmarks = false } = {}) {
  const g = geometry(state);
  const rad = (state.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = g.W / 2;
  const cy = g.H / 2;
  const hw = g.sw / 2 + g.r * 0.15;
  const hh = g.sh / 2 + g.r * 0.15;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const add = (x, y, pad) => {
    minX = Math.min(minX, x - pad);
    maxX = Math.max(maxX, x + pad);
    minY = Math.min(minY, y - pad);
    maxY = Math.max(maxY, y + pad);
  };

  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const x = sx * hw;
    const y = sy * hh;
    add(cx + x * cos - y * sin, cy + x * sin + y * cos, 0);
  }

  if (includePostmarks) {
    for (const pm of state.postmarks || []) {
      const l = postmarkLayout(pm, g.W, g.H);
      const x = l.cx - cx;
      const y = l.cy - cy;
      add(cx + x * cos - y * sin, cy + x * sin + y * cos, l.r * 1.08);

      if (pm.bars) {
        /* the bars stick out past the ring, so the trim box has to cover them */
        const prad = ((pm.rotation ?? 0) * Math.PI) / 180;
        for (const bx of [l.r * 1.3, l.r * 2.78]) {
          for (const by of [-l.r * 0.5, l.r * 0.5]) {
            const bx2 = l.cx + bx * Math.cos(prad) - by * Math.sin(prad);
            const by2 = l.cy + bx * Math.sin(prad) + by * Math.cos(prad);
            const ox = bx2 - cx;
            const oy = by2 - cy;
            add(cx + ox * cos - oy * sin, cy + ox * sin + oy * cos, 0);
          }
        }
      }
    }
  }

  const x = Math.max(0, Math.floor(minX));
  const y = Math.max(0, Math.floor(minY));
  const right = Math.min(g.W, Math.ceil(maxX));
  const bottom = Math.min(g.H, Math.ceil(maxY));

  return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
}

/*
 * Where the two panes of a stacked export land, in output pixels. The gap is
 * given in canvas pixels so a slider reads the same at every scale.
 */
export function pairLayout({ scale = 1, gap = 0, bleedPx = 0 } = {}) {
  const bleed = Math.max(0, Math.round(bleedPx));
  const paneW = Math.max(1, Math.round(CANVAS_W * scale));
  const paneH = Math.max(1, Math.round(CANVAS_H * scale));
  const gapPx = Math.max(0, Math.round(Math.max(0, gap) * scale));
  return {
    width: paneW + bleed * 2,
    height: paneH * 2 + gapPx + bleed * 2,
    paneW,
    paneH,
    gapPx,
    bleed,
  };
}

export function renderExportCanvas({
  state,
  image,
  kind = "stamp",
  trim = true,
  scale = 1,
  bleedPx = 0,
  gap = 0,
  pierce = false,
}) {
  const includePostmarks = kind === "stamp";
  /* "both" is the pair as one file: the stamp pane stacked over the photo pane */
  const stacked = kind === "both";
  const bleed = Math.max(0, Math.round(bleedPx));

  if (stacked) {
    const plan = pairLayout({ scale, gap, bleedPx: bleed });
    const out = document.createElement("canvas");
    out.width = plan.width;
    out.height = plan.height;
    const ctx = out.getContext("2d");

    /*
     * A single flat image cannot carry a transparent stamp pane: a look set to
     * "Transparent" would leave the stamp floating over nothing, so the pair
     * always gets its paper. The underlay also covers sub-pixel seams between
     * the panes once the frame is scaled.
     */
    const paperState = state.bg === "paper" ? state : { ...state, bg: "paper" };
    paintPaper(ctx, paperState.paper, 0, 0, out.width, out.height);

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paintStamp(ctx, paperState, image, { align: true });
    ctx.translate(0, CANVAS_H + Math.max(0, gap));
    paintPhoto(ctx, state, image, { pierce });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return out;
  }

  /* a cutout is the whole photo with a window in it, so trimming would crop it
     down to the window and drop the photo the window was cut from */
  const bounds =
    trim && kind === "stamp"
      ? pieceBounds(state, { includePostmarks })
      : { x: 0, y: 0, w: CANVAS_W, h: CANVAS_H };

  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(bounds.w * scale) + bleed * 2);
  out.height = Math.max(1, Math.round(bounds.h * scale) + bleed * 2);

  const ctx = out.getContext("2d");
  /* the bleed ring repeats the paper tint, so a cut line can drift without white */
  if (bleed && state.bg === "paper") {
    ctx.fillStyle = state.paper;
    ctx.fillRect(0, 0, out.width, out.height);
  }
  ctx.setTransform(scale, 0, 0, scale, -bounds.x * scale + bleed, -bounds.y * scale + bleed);

  if (kind === "stamp") paintStamp(ctx, state, image);
  else paintPhoto(ctx, state, image, { pierce });

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return out;
}

/* ------------------------------------------------------------- sheet ----- */

/* real paper, at a real print resolution */
export const PAGE_SIZES = {
  a4: { label: "A4", mmW: 210, mmH: 297 },
  letter: { label: "Letter", mmW: 215.9, mmH: 279.4 },
};

export const PRINT_DPI = 300;
export const SHEET_MARGIN_MM = 10;
export const SHEET_GAP_MM = 6;

const mmToPx = (mm) => (mm / 25.4) * PRINT_DPI;

/*
 * Lays the tiles out in millimetres so the sheet comes out at true size: a
 * 40 mm tile measures 40 mm on the paper, not 40 mm of screen pixels.
 */
export function sheetPlan({
  page = "a4",
  mm = 40,
  aspect = 1,
  marginMm = SHEET_MARGIN_MM,
  gapMm = SHEET_GAP_MM,
} = {}) {
  const size = PAGE_SIZES[page] || PAGE_SIZES.a4;
  const availW = size.mmW - marginMm * 2;
  const availH = size.mmH - marginMm * 2;

  let tileMm = Math.min(mm, availW);
  let tileMmH = tileMm * aspect;
  if (tileMmH > availH) {
    const fit = availH / tileMmH;
    tileMm *= fit;
    tileMmH *= fit;
  }
  const clamped = tileMm < mm - 0.01;

  const cols = Math.max(1, Math.floor((availW + gapMm) / (tileMm + gapMm)));
  const rows = Math.max(1, Math.floor((availH + gapMm) / (tileMmH + gapMm)));

  const gridW = cols * tileMm + (cols - 1) * gapMm;
  const gridH = rows * tileMmH + (rows - 1) * gapMm;

  return {
    page,
    label: size.label,
    dpi: PRINT_DPI,
    pageW: Math.round(mmToPx(size.mmW)),
    pageH: Math.round(mmToPx(size.mmH)),
    cols,
    rows,
    count: cols * rows,
    tileMm: +tileMm.toFixed(1),
    tileMmH: +tileMmH.toFixed(1),
    tileW: Math.round(mmToPx(tileMm)),
    tileH: Math.round(mmToPx(tileMmH)),
    gapPx: mmToPx(gapMm),
    x0: mmToPx((size.mmW - gridW) / 2),
    y0: mmToPx((size.mmH - gridH) / 2),
    clamped,
  };
}

/* corner crop marks, sitting in the gap outside each tile */
function drawCutMarks(ctx, x, y, w, h, gap) {
  const arm = Math.min(gap * 0.55, mmToPx(2.2));
  const offset = Math.min(gap * 0.16, mmToPx(0.6));

  ctx.save();
  ctx.strokeStyle = "rgba(20, 24, 23, 0.65)";
  ctx.lineWidth = Math.max(1, mmToPx(0.12));
  ctx.beginPath();
  for (const [cx, cy, sx, sy] of [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ]) {
    ctx.moveTo(cx - sx * offset, cy);
    ctx.lineTo(cx - sx * (offset + arm), cy);
    ctx.moveTo(cx, cy - sy * offset);
    ctx.lineTo(cx, cy - sy * (offset + arm));
  }
  ctx.stroke();
  ctx.restore();
}

export function renderSheet({ state, image, page = "a4", mm = 40, bleedMm = 0 }) {
  const bounds = pieceBounds(state, { includePostmarks: true });
  const plan = sheetPlan({
    page,
    mm,
    aspect: bounds.h / Math.max(1, bounds.w),
  });
  /* more bleed than half the gap would make neighbouring tiles overlap */
  const bleed = Math.min(Math.max(0, bleedMm), SHEET_GAP_MM / 2);
  const bleedPx = bleed ? mmToPx(bleed) : 0;

  const out = document.createElement("canvas");
  out.width = plan.pageW;
  out.height = plan.pageH;
  const ctx = out.getContext("2d");

  /* the page is plain white: the tiles carry their own paper tint */
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);

  const tile = renderExportCanvas({
    state: { ...state, bg: "clear" },
    image,
    kind: "stamp",
    trim: true,
    scale: plan.tileW / Math.max(1, bounds.w),
    bleedPx,
  });

  const stepX = plan.tileW + plan.gapPx;
  const stepY = plan.tileH + plan.gapPx;

  for (let row = 0; row < plan.rows; row++) {
    for (let col = 0; col < plan.cols; col++) {
      const x = plan.x0 + col * stepX;
      const y = plan.y0 + row * stepY;
      /* the tile is drawn larger than the trim box so the bleed shows past it */
      ctx.drawImage(
        tile,
        x - bleedPx,
        y - bleedPx,
        plan.tileW + bleedPx * 2,
        plan.tileH + bleedPx * 2,
      );
      drawCutMarks(ctx, x, y, plan.tileW, plan.tileH, plan.gapPx);
    }
  }

  return { canvas: out, plan: { ...plan, bleedMm: +bleed.toFixed(1) } };
}

/* ---------------------------------------------------------- calibration --- */

/*
 * A printer left on "fit to page" shrinks the sheet, so a stamp that measured
 * 40 mm on screen comes off the paper at 38 mm and no longer fills the window.
 * This card proves the scale: a 100 mm ruler, a 50 mm square and the stamp and
 * cut window at the size chosen in the export panel.
 */
const CAL_W_MM = 120;
const CAL_MARGIN_MM = 10;
const CAL_TILE_TOP_MM = 131;

export function calibrationPlan({ state, mm = 40, dpi = PRINT_DPI } = {}) {
  const bounds = pieceBounds(state, { includePostmarks: true });
  const g = geometry(state);
  /* never wider than the card's column, and never a stamp too small to measure */
  const tileMm = Math.min(Math.max(10, mm), CAL_W_MM - CAL_MARGIN_MM * 2);
  const perMm = tileMm / Math.max(1, bounds.w);
  const tileHmm = bounds.h * perMm;

  return {
    cardWmm: CAL_W_MM,
    cardHmm: CAL_TILE_TOP_MM + tileHmm + 16,
    tileMm,
    tileHmm,
    /* the window is measured unrotated: a rotated box has no single width */
    winMm: g.sw * perMm,
    winHmm: g.sh * perMm,
    tileTop: CAL_TILE_TOP_MM,
    dpi,
  };
}

export function renderCalibration({ state, mm = 40, dpi = PRINT_DPI }) {
  const plan = calibrationPlan({ state, mm, dpi });
  const px = (v) => (v / 25.4) * dpi;
  const sans = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const ink = "#141817";
  const mute = "#57625f";

  const out = document.createElement("canvas");
  out.width = Math.round(px(plan.cardWmm));
  out.height = Math.round(px(plan.cardHmm));
  const ctx = out.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.strokeStyle = "rgba(20,24,23,.28)";
  ctx.lineWidth = px(0.25);
  ctx.strokeRect(px(0.5), px(0.5), out.width - px(1), out.height - px(1));

  ctx.fillStyle = ink;
  ctx.font = `600 ${px(6.4)}px Georgia, "Times New Roman", serif`;
  ctx.fillText("Print Scale Check", px(CAL_MARGIN_MM), px(17));

  ctx.fillStyle = mute;
  ctx.font = `${px(3.1)}px ${sans}`;
  ctx.fillText("Print at 100% — “Actual size”, not “Fit to page”.", px(CAL_MARGIN_MM), px(24));
  ctx.fillText("Then measure the line and the square with a ruler.", px(CAL_MARGIN_MM), px(29.5));

  /* 100 mm ruler: the one measurement everything else follows from */
  const rulerY = px(42);
  ctx.strokeStyle = ink;
  ctx.lineWidth = px(0.25);
  ctx.beginPath();
  ctx.moveTo(px(CAL_MARGIN_MM), rulerY);
  ctx.lineTo(px(CAL_MARGIN_MM + 100), rulerY);
  for (let i = 0; i <= 20; i++) {
    const x = px(CAL_MARGIN_MM + i * 5);
    ctx.moveTo(x, rulerY);
    ctx.lineTo(x, rulerY - px(i % 2 === 0 ? 4 : 2.4));
  }
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = `${px(2.9)}px ${sans}`;
  ctx.textAlign = "center";
  for (let mark = 0; mark <= 100; mark += 10) {
    ctx.fillText(String(mark), px(CAL_MARGIN_MM + mark), rulerY + px(5.2));
  }
  ctx.textAlign = "left";

  ctx.fillStyle = mute;
  ctx.font = `${px(3)}px ${sans}`;
  ctx.fillText("This line measures 100 mm end to end.", px(CAL_MARGIN_MM), px(54));

  /* the square catches a printer that stretches one axis only */
  const sqX = px(CAL_MARGIN_MM);
  const sqY = px(62);
  const sqS = px(50);
  ctx.strokeStyle = ink;
  ctx.lineWidth = px(0.35);
  ctx.strokeRect(sqX, sqY, sqS, sqS);
  ctx.fillStyle = mute;
  ctx.fillText("50 mm square", sqX + px(2.5), sqY + px(6));

  ctx.fillStyle = mute;
  ctx.fillText(
    `Stamp at ${plan.tileMm.toFixed(1)} × ${plan.tileHmm.toFixed(1)} mm`,
    px(10),
    px(121),
  );
  ctx.fillStyle = ink;
  ctx.font = `600 ${px(3.3)}px ${sans}`;
  ctx.fillText(
    `Cut window: ${plan.winMm.toFixed(1)} × ${plan.winHmm.toFixed(1)} mm`,
    px(10),
    px(126.5),
  );

  /* the stamp and its window at true print size */
  const tileX = px(10);
  const tileY = px(plan.tileTop);
  const tileW = px(plan.tileMm);
  const tileH = px(plan.tileHmm);

  ctx.save();
  ctx.setLineDash([px(2), px(1.4)]);
  ctx.strokeStyle = "rgba(20,24,23,.45)";
  ctx.lineWidth = px(0.3);
  ctx.strokeRect(tileX, tileY, tileW, tileH);
  ctx.restore();

  const winW = px(plan.winMm);
  const winH = px(plan.winHmm);
  const winX = tileX + (tileW - winW) / 2;
  const winY = tileY + (tileH - winH) / 2;

  ctx.fillStyle = "rgba(104,195,165,.14)";
  ctx.fillRect(winX, winY, winW, winH);
  ctx.strokeStyle = ink;
  ctx.lineWidth = px(0.45);
  ctx.strokeRect(winX, winY, winW, winH);

  ctx.fillStyle = mute;
  ctx.font = `${px(2.8)}px ${sans}`;
  ctx.fillText(
    "Solid: the cut window at real size · dashed: the stamp · 300 dpi.",
    px(10),
    px(plan.cardHmm - 6),
  );

  return { canvas: out, plan };
}
