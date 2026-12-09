export const CANVAS_W = 1080;
export const CANVAS_H = 1350;

/*
 * The frame is 4:5 out of the box, but a photo is rarely that shape: a state
 * may carry its own picture ratio (width / height), and every frame — both
 * previews and every export — takes its height from it while staying 1080 wide.
 */
export const DEFAULT_RATIO = CANVAS_W / CANVAS_H;
export const MIN_RATIO = 0.4;
export const MAX_RATIO = 2.6;
export const MIN_MARGIN = 0.02;
export const MAX_MARGIN = 0.28;
export const clampMargin = (value) =>
  Math.min(MAX_MARGIN, Math.max(MIN_MARGIN, Number.isFinite(value) ? value : DEFAULT_MARGIN));

/*
 * The reference postage stamp measures its paper band as a share of the photo's
 * short side: `border` 0–100 grows a band of 0–36% around it. The app stores
 * that band as a fraction of the whole card, which is the same number after the
 * photo has been inset, so these two helpers translate between the two.
 */
export const BORDER_SHARE = 0.36;
export const marginFromBorderPercent = (percent) => {
  const share = (Math.min(100, Math.max(0, Number(percent) || 0)) / 100) * BORDER_SHARE;
  return clampMargin(share / (1 + 2 * share));
};
export const borderPercentFromMargin = (margin) => {
  const value = clampMargin(margin);
  const share = value / (1 - 2 * value);
  return Math.round(Math.min(1, Math.max(0, share / BORDER_SHARE)) * 100);
};
export const DEFAULT_MARGIN = marginFromBorderPercent(50);

/*
 * A layout canvas is sized from the photo, so a large upload could ask for a
 * canvas a phone will not allocate. Every non-cut layout caps its long side.
 */
export const MAX_LAYOUT_PX = 2400;

/* the postcard is always a landscape 3:2 card, whatever shape the photo is */
export const POSTCARD_W = 1800;
export const POSTCARD_H = 1200;

export const LAYOUT_IDS = ["cut", "framed", "polaroid", "postcard"];

export function frameSize(state) {
  const wanted = Number(state?.ratio);
  const ratio =
    Number.isFinite(wanted) && wanted > 0
      ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, wanted))
      : DEFAULT_RATIO;
  return { W: CANVAS_W, H: Math.max(1, Math.round(CANVAS_W / ratio)) };
}

export const DEFAULT_FRAME = { zoom: 1, rotate: 0, flipX: false };

export const DEFAULT_TONE = { brightness: 100, contrast: 100, saturation: 100 };

export const DEFAULT_PAPER_COLOR = "#120f17";

export const DEFAULT_LABEL = {
  value: "5",
  country: "STUDIO",
  show: false,
  fontSize: 100,
};

/*
 * The framed card's perforation, shaped the way the reference panel offers it:
 * `teeth` is the count along the card's long edge (the short edge gets the
 * proportional count that keeps the pitch square), `teethSize` is 0–100 on top
 * of that pitch, and the paper band around the photo is the border margin.
 */
export const DEFAULT_TEETH = 11;
export const MIN_TEETH = 3;
export const MAX_TEETH = 40;
export const clampTeeth = (value) => {
  const count = Math.round(Number(value));
  /* 0 is what older looks stored before this control existed, so it means the
     new default rather than the smallest count */
  if (!Number.isFinite(count) || count <= 0) return DEFAULT_TEETH;
  return Math.min(MAX_TEETH, Math.max(MIN_TEETH, count));
};

export const DEFAULT_TEETH_SIZE = 50;
export const clampTeethSize = (value) => {
  const size = Number(value);
  return Number.isFinite(size) ? Math.min(100, Math.max(0, Math.round(size))) : DEFAULT_TEETH_SIZE;
};

/* the radius of a tooth as a fraction of the pitch, at 0–100 teeth size */
export const toothRadiusFor = (size) => 0.15 + (clampTeethSize(size) / 100) * 0.3;

/*
 * The glow that traces the perforated edge. "auto" flips between dark and light
 * with the paper, so it stays visible on white stock and on charcoal, while the
 * two 0–100 sliders keep the shipped look at 50: strength scales the alpha and
 * width scales the spread. A strength or width of zero removes it entirely.
 */
export const DEFAULT_EDGE = { color: "auto", strength: 50, width: 50 };
export const clampEdgeAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.min(100, Math.max(0, Math.round(amount))) : 50;
};

export const DEFAULT_STATE = {
  layout: "cut",
  margin: DEFAULT_MARGIN,
  ratio: DEFAULT_RATIO,
  shape: 0.75,
  size: 0.42,
  perf: 7,
  teeth: DEFAULT_TEETH,
  teethSize: DEFAULT_TEETH_SIZE,
  rotation: 0,
  paper: DEFAULT_PAPER_COLOR,
  bg: "paper",
  cx: 0.5,
  cy: 0.5,
  frame: { ...DEFAULT_FRAME },
  tone: { ...DEFAULT_TONE },
  edge: { ...DEFAULT_EDGE },
  label: { ...DEFAULT_LABEL },
  caption: "",
  postmarks: [],
};

/* the drawn size of a photo, whether it is an <img>, a bitmap or a canvas */
export function imageSize(image) {
  const width = image?.naturalWidth || image?.width || CANVAS_W;
  const height = image?.naturalHeight || image?.height || CANVAS_H;
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

/*
 * One uniform paper band around the photo, shared by the framed card and its
 * mini copy. The band is the same number of pixels on all four sides — never a
 * proportional inset that fattens the long edge — so the Border control only
 * grows the paper around the picture.
 */
export function framedInsets(state, W, H) {
  const margin = clampMargin(state.margin ?? DEFAULT_MARGIN);
  const band = Math.max(1, Math.round(Math.min(W, H) * margin));
  const innerW = Math.max(1, W - band * 2);
  const innerH = Math.max(1, H - band * 2);
  return { innerX: band, innerY: band, innerW, innerH, marginX: band, marginY: band, band };
}

/*
 * The photo keeps its own size and the card grows around it: the band is added
 * outside the picture, so moving Border never shrinks or crops the image. Only
 * the memory cap can scale the whole card (photo included) on huge uploads.
 */
export function framedStampSize(state, image) {
  const { width: imageWidth, height: imageHeight } = imageSize(image);
  const margin = clampMargin(state.margin ?? DEFAULT_MARGIN);
  const short = Math.min(imageWidth, imageHeight);
  const bandUnit = (margin * short) / (1 - 2 * margin);
  /*
   * Size the memory cap for the widest border the slider can reach, not the
   * current one. If the cap followed the live margin, increasing Border would
   * quietly rescale the photo; pinning it to the worst case keeps the picture
   * the same size while the paper band grows.
   */
  const capMargin = Math.max(margin, marginFromBorderPercent(100));
  const capBand = (capMargin * short) / (1 - 2 * capMargin);
  const maxCard = Math.max(imageWidth, imageHeight) + capBand * 2;
  /* a couple of pixels of headroom for the rounded pieces below */
  const scale = Math.min(1, (MAX_LAYOUT_PX - 4) / maxCard);

  const innerW = Math.max(1, Math.round(imageWidth * scale));
  const innerH = Math.max(1, Math.round(imageHeight * scale));
  const band = Math.max(1, Math.round(bandUnit * scale));
  const W = innerW + band * 2;
  const H = innerH + band * 2;
  return { W, H, band, innerX: band, innerY: band, innerW, innerH, marginX: band, marginY: band };
}

/*
 * A polaroid is thin on three sides and deep at the bottom, with just enough
 * transparent canvas around the card for its shadow to land on.
 */
export function polaroidStampSize(state, image) {
  const { width: imageWidth, height: imageHeight } = imageSize(image);
  const margin = clampMargin(state.margin ?? DEFAULT_MARGIN);
  const side = Math.max(2, Math.round(imageWidth * margin));
  const band = Math.max(Math.round(side * 2.2), Math.round((imageWidth + side * 2) * 0.13));
  const cardW = imageWidth + side * 2;
  const cardH = imageHeight + side + band;
  const pad = Math.max(2, Math.round(cardW * 0.035));
  /* a few pixels of headroom: each piece is rounded separately, and the sum
     must still land inside the cap rather than a pixel past it */
  const fit = Math.min(1, (MAX_LAYOUT_PX - 4) / Math.max(cardW + pad * 2, cardH + pad * 2));
  const px = (value) => Math.max(1, Math.round(value * fit));

  const innerW = px(imageWidth);
  const innerH = px(imageHeight);
  const gapX = px(side);
  const bandH = px(band);
  const padPx = px(pad);
  const cardWidth = innerW + gapX * 2;
  const cardHeight = innerH + gapX + bandH;

  return {
    W: cardWidth + padPx * 2,
    H: cardHeight + padPx * 2,
    pad: padPx,
    cardX: padPx,
    cardY: padPx,
    cardW: cardWidth,
    cardH: cardHeight,
    innerX: padPx + gapX,
    innerY: padPx + gapX,
    innerW,
    innerH,
    band: bandH,
    bandY: padPx + gapX + innerH,
  };
}

/* a real postcard is 3:2 landscape, whatever shape the photo is */
export function postcardStampSize() {
  return { W: POSTCARD_W, H: POSTCARD_H };
}

/* the canvas each layout draws onto, keyed by its state.layout id */
export function layoutCanvasSize(layout, state, image) {
  const entry = LAYOUTS[layout] || LAYOUTS.cut;
  return entry.size(state, image);
}

export function stampCanvasSize(state, image) {
  return layoutCanvasSize(state.layout, state, image);
}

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

/* the stock every layout prints on: a tint under a grain */
export function drawPaper(ctx, color, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = paperPattern(ctx);
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/* one place where a layout's drop shadow is described */
export function drawShadow(
  ctx,
  { color = "rgba(0, 0, 0, 0.35)", blur = 12, offsetX = 0, offsetY = 0 },
  draw,
) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = offsetX;
  ctx.shadowOffsetY = offsetY;
  draw();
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

/*
 * The layout picker paints four miniatures on every look change, so it gets its
 * own tiny gradient instead of decoding the uploaded photo for a 56 px chip.
 */
export function createThumbImage() {
  const c = document.createElement("canvas");
  c.width = 120;
  c.height = 150;
  const g = c.getContext("2d");

  const grad = g.createLinearGradient(0, 0, 0, 150);
  grad.addColorStop(0, "#1c2b3f");
  grad.addColorStop(0.45, "#6b6a86");
  grad.addColorStop(0.72, "#d98d68");
  grad.addColorStop(1, "#f4c99a");
  g.fillStyle = grad;
  g.fillRect(0, 0, 120, 150);

  g.fillStyle = "rgba(255, 236, 210, 0.55)";
  g.beginPath();
  g.arc(78, 46, 13, 0, Math.PI * 2);
  g.fill();

  return c;
}

/* -------------------------------------------------------------- geometry --- */

export function geometry(state, W = frameSize(state).W, H = frameSize(state).H) {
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

/*
 * One pitch around the whole piece: a hole sits on every corner and the gaps
 * between holes are the same on the long and the short edge, the way a
 * perforated sheet is punched. Exact equality needs the pitch to divide both
 * edges, which a free-form cut window rarely allows, so the counts nearest the
 * wanted pitch whose two pitches land closest together win — well under a pixel
 * apart at any usable size.
 */
export function perfGrid(w, h, r) {
  const target = Math.max(1, r * 3);
  const a0 = Math.max(1, Math.round(w / target));
  const b0 = Math.max(1, Math.round(h / target));
  let best = { a: a0, b: b0, error: Infinity, drift: Infinity };

  for (let a = Math.max(1, a0 - 3); a <= a0 + 3; a++) {
    for (let b = Math.max(1, b0 - 3); b <= b0 + 3; b++) {
      const px = w / a;
      const py = h / b;
      const error = Math.abs(px - py);
      const drift = Math.abs((px + py) / 2 - target);
      const closer = error < best.error - 1e-6;
      if (closer || (Math.abs(error - best.error) <= 1e-6 && drift < best.drift)) {
        best = { a, b, error, drift };
      }
    }
  }

  return { a: best.a, b: best.b, pitch: (w / best.a + h / best.b) / 2 };
}

/*
 * The holes are cut out of the piece, so the outline dips into the paper at each
 * one and the corners are scooped by a quarter circle instead of turning a
 * square corner.
 */
export function stampPath(x, y, w, h, r) {
  const p = new Path2D();
  const PI = Math.PI;
  const { a, b } = perfGrid(w, h, r);
  const sx = w / a;
  const sy = h / b;

  /* top edge, left to right, into the top-right corner */
  p.moveTo(x + r, y);
  for (let i = 1; i < a; i++) {
    const c = x + i * sx;
    p.lineTo(c - r, y);
    p.arc(c, y, r, PI, 0, true);
  }
  p.lineTo(x + w - r, y);
  p.arc(x + w, y, r, PI, PI / 2, true);

  /* right edge, top to bottom, into the bottom-right corner */
  for (let i = 1; i < b; i++) {
    const c = y + i * sy;
    p.lineTo(x + w, c - r);
    p.arc(x + w, c, r, -PI / 2, PI / 2, true);
  }
  p.lineTo(x + w, y + h - r);
  p.arc(x + w, y + h, r, -PI / 2, PI, true);

  /* bottom edge, right to left, into the bottom-left corner */
  for (let i = a - 1; i >= 1; i--) {
    const c = x + i * sx;
    p.lineTo(c + r, y + h);
    p.arc(c, y + h, r, 0, PI, true);
  }
  p.lineTo(x + r, y + h);
  p.arc(x, y + h, r, 0, -PI / 2, true);

  /* left edge, bottom to top, back into the corner we started from */
  for (let i = b - 1; i >= 1; i--) {
    const c = y + i * sy;
    p.lineTo(x, c + r);
    p.arc(x, c, r, PI / 2, -PI / 2, true);
  }
  p.lineTo(x, y + r);
  p.arc(x, y, r, PI / 2, 0, true);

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
  const { W, H } = frameSize(state);
  const zoom = Math.max(0.2, frame.zoom ?? 1);
  const rad = ((frame.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));

  /* size the image so that, once rotated, it still covers the whole frame */
  const needW = W * cos + H * sin;
  const needH = W * sin + H * cos;
  const s = Math.max(needW / iw, needH / ih) * zoom;
  const filter = toneFilter(state.tone);

  ctx.save();
  if (filter) ctx.filter = filter;
  ctx.translate(shiftX + W / 2, shiftY + H / 2);
  ctx.rotate(rad);
  ctx.scale(frame.flipX ? -1 : 1, 1);
  ctx.drawImage(image, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
  ctx.restore();
}

export function drawPhotoContained(ctx, image, x, y, w, h, state) {
  if (!image) return;
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;

  const frame = state.frame || DEFAULT_FRAME;
  const zoom = Math.max(0.2, frame.zoom ?? 1);
  const rad = ((frame.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const rotatedW = iw * cos + ih * sin;
  const rotatedH = iw * sin + ih * cos;
  const scale = Math.min(w / rotatedW, h / rotatedH) * zoom;
  const filter = toneFilter(state.tone);

  ctx.save();
  if (filter) ctx.filter = filter;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(rad);
  ctx.scale(frame.flipX ? -1 : 1, 1);
  ctx.drawImage(image, (-iw * scale) / 2, (-ih * scale) / 2, iw * scale, ih * scale);
  ctx.restore();
}

export function contrastingInk(color) {
  const match = /^#?([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.exec(color || "");
  if (!match) return "#fffdf7";
  /* translucency does not change which ink reads against the stock */
  let hex = match[1];
  if (hex.length === 3 || hex.length === 4) {
    hex = [...hex.slice(0, 3)].map((digit) => digit + digit).join("");
  }
  hex = hex.slice(0, 6);
  const channels = [0, 2, 4].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  const lightContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (luminance + 0.05) / 0.05;
  return lightContrast >= darkContrast ? "#fffdf7" : "#201b16";
}

function drawStampLabel(ctx, label, paper, W, H, innerX, innerY, innerW, radius) {
  if (!label?.show) return;
  const scale = Math.min(1.6, Math.max(0.6, (label.fontSize ?? DEFAULT_LABEL.fontSize) / 100));
  const safeInset = Math.max(radius * 1.5, W * 0.02);
  const topSize = Math.max(12, Math.min(innerY * 0.6, W * 0.06 * scale));
  const valueSize = Math.max(12, Math.min(innerY * 0.75, W * 0.12 * scale));
  const bottomY = H - innerY / 2;

  ctx.save();
  ctx.fillStyle = contrastingInk(paper);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.font = `${topSize}px "Instrument Serif", Georgia, serif`;
  ctx.fillText(label.country || "", innerX + innerW / 2, innerY / 2, innerW - safeInset * 2);

  ctx.textAlign = "right";
  ctx.font = `${valueSize}px "Instrument Serif", Georgia, serif`;
  ctx.fillText(label.value || "", innerX + innerW - safeInset, bottomY, innerW - safeInset * 2);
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
  const { W, H } = frameSize(state);
  const key = [
    W,
    H,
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
  canvas.width = W;
  canvas.height = H;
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

function paintCutStamp(ctx, state, image, { align = false } = {}) {
  const g = geometry(state);
  const { W, H, sw, sh, r } = g;
  const angleRad = (state.rotation * Math.PI) / 180;

  if (state.bg === "paper") {
    drawPaper(ctx, state.paper, 0, 0, W, H);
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

  ctx.restore();

  /* the postmark overlay follows this rotation, so marks turn with the piece */
  return { x: px, y: py, rotation: angleRad };
}

/*
 * The perforation of the reference postage-stamp effect: `teeth` bites along the
 * long edge, spaced one pitch apart with the corners left solid, and each bite a
 * half-moon punched slightly inside the edge rather than a full hole centred on
 * it. One path carries the card and the notches so a single evenodd clip leaves
 * the bites transparent.
 */
export function cutNotches(state, W, H) {
  const teeth = clampTeeth(state.teeth ?? DEFAULT_TEETH);
  const long = Math.max(W, H);
  const short = Math.min(W, H);
  const pitch = long / (teeth + 1);
  const shortCount = Math.max(1, Math.round(short / pitch) - 1);
  const radius = Math.max(2, pitch * toothRadiusFor(state.teethSize));
  const inset = radius * 0.4;

  /* evenly spread with a half pitch gap at either corner, never a notch on it */
  const spread = (length, count) =>
    Array.from({ length: count }, (_, index) => (length / (count + 1)) * (index + 1));

  const across = W >= H ? teeth : shortCount;
  const down = W >= H ? shortCount : teeth;
  const notches = [];

  for (const x of spread(W, across)) {
    notches.push({ x, y: inset, side: "top" }, { x, y: H - inset, side: "bottom" });
  }
  for (const y of spread(H, down)) {
    notches.push({ x: inset, y, side: "left" }, { x: W - inset, y, side: "right" });
  }

  const path = new Path2D();
  path.rect(0, 0, W, H);
  for (const notch of notches) {
    path.moveTo(notch.x + radius, notch.y);
    path.arc(notch.x, notch.y, radius, 0, Math.PI * 2);
    path.closePath();
  }
  return { radius, notches, path };
}

/*
 * A perforated card at any size: the framed layout is this at full size, the
 * postcard's corner stamp is this shrunk into the card, so both share one draw.
 */
function drawFramedCard(ctx, state, image, { x = 0, y = 0, W, H }) {
  const { innerX, innerY, innerW, innerH } = framedInsets(state, W, H);
  const { radius, notches, path: outline } = cutNotches(state, W, H);
  /* the reference effect measures its shadow against a 515 px stamp */
  const k = Math.min(W, H) / 515;

  ctx.save();
  ctx.translate(x, y);

  /* the soft drop shadow the card throws, offset the way the reference does */
  drawShadow(
    ctx,
    {
      color: "rgba(0, 0, 0, 0.45)",
      blur: Math.max(4, 10 * k),
      offsetX: Math.max(1, 3 * k),
      offsetY: Math.max(1, 3 * k),
    },
    () => {
      ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
      ctx.fill(outline, "evenodd");
    },
  );

  ctx.save();
  ctx.clip(outline, "evenodd");
  drawPaper(ctx, state.paper, 0, 0, W, H);
  ctx.restore();

  /*
   * A soft luminous edge along the whole perforated boundary. Clipped to the
   * card and stroked with the evenodd outline, only the paper side of the line
   * survives, so the glow follows the scallops and the flat runs between them.
   * Layered widths make the falloff; the colour comes from the panel, where
   * "auto" flips between dark and light so white and charcoal stock both read.
   */
  const edge = { ...DEFAULT_EDGE, ...(state.edge || {}) };
  const edgeStrength = clampEdgeAmount(edge.strength) / 50;
  const edgeWidth = clampEdgeAmount(edge.width) / 50;
  /* the framed layout owns the outline control; the postcard's mini stays plain */
  if (state.layout === "framed" && edgeStrength > 0 && edgeWidth > 0) {
    const ink = edge.color === "auto" ? contrastingInk(state.paper) : edge.color;
    const glowUnit = Math.max(1, radius * 0.14) * edgeWidth;
    const glowLayers = [
      { width: glowUnit * 5, alpha: 0.05 * edgeStrength },
      { width: glowUnit * 3, alpha: 0.09 * edgeStrength },
      { width: glowUnit * 1.6, alpha: 0.16 * edgeStrength },
      { width: glowUnit * 0.7, alpha: 0.34 * edgeStrength },
    ];
    ctx.save();
    ctx.clip(outline, "evenodd");
    ctx.strokeStyle = ink;
    for (const layer of glowLayers) {
      ctx.globalAlpha = Math.min(1, layer.alpha);
      /* half the stroke sits outside the clip, so double it for the visible width */
      ctx.lineWidth = layer.width * 2;
      ctx.stroke(outline);
    }
    ctx.restore();
  }

  /* the bites are real holes, so a clear background shows through them */
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  for (const notch of notches) {
    ctx.beginPath();
    ctx.arc(notch.x, notch.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX, innerY, innerW, innerH);
  ctx.clip();
  drawPhotoContained(ctx, image, innerX, innerY, innerW, innerH, state);
  ctx.restore();

  ctx.save();
  ctx.clip(outline, "evenodd");
  drawStampLabel(ctx, state.label, state.paper, W, H, innerX, innerY, innerW, radius);
  ctx.restore();

  ctx.restore();
}

function paintFramedStamp(ctx, state, image) {
  const { W, H } = framedStampSize(state, image);
  ctx.clearRect(0, 0, W, H);
  drawFramedCard(ctx, state, image, { W, H });
}

/* the handwritten line in a polaroid's deep bottom band */
function drawCaption(ctx, caption, paper, x, y, w, size) {
  const value = String(caption || "").trim();
  if (!value) return;
  ctx.save();
  ctx.fillStyle = contrastingInk(paper);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `500 ${Math.max(10, Math.round(size))}px "Segoe Script", "Bradley Hand", "Brush Script MT", Georgia, serif`;
  ctx.fillText(value, x + w / 2, y, w * 0.92);
  ctx.restore();
}

function paintPolaroidStamp(ctx, state, image) {
  const { W, H, cardX, cardY, cardW, cardH, innerX, innerY, innerW, innerH, band, bandY } =
    polaroidStampSize(state, image);

  ctx.clearRect(0, 0, W, H);
  drawShadow(
    ctx,
    {
      color: "rgba(0, 0, 0, 0.30)",
      blur: Math.max(6, cardW * 0.025),
      offsetY: Math.max(3, cardW * 0.01),
    },
    () => drawPaper(ctx, state.paper, cardX, cardY, cardW, cardH),
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX, innerY, innerW, innerH);
  ctx.clip();
  drawPhotoContained(ctx, image, innerX, innerY, innerW, innerH, state);
  ctx.restore();

  drawCaption(
    ctx,
    state.caption,
    state.paper,
    innerX,
    bandY + band / 2,
    innerW,
    Math.min(band * 0.42, W * 0.09),
  );
}

/* a small card photo on the left, messages and a corner stamp on the right */
function paintPostcardStamp(ctx, state, image) {
  const { W, H } = postcardStampSize();
  ctx.clearRect(0, 0, W, H);
  drawPaper(ctx, state.paper, 0, 0, W, H);

  const pad = Math.round(H * 0.055);
  const photoX = pad;
  const photoY = pad;
  const photoW = Math.round(W * 0.54);
  const band = state.caption ? Math.round(H * 0.075) : 0;
  const photoH = H - pad * 2 - band;

  drawPhotoContained(ctx, image, photoX, photoY, photoW, photoH, state);

  if (band) {
    drawCaption(
      ctx,
      state.caption,
      state.paper,
      photoX,
      photoY + photoH + band / 2,
      photoW,
      Math.min(band * 0.5, W * 0.04),
    );
  }

  /* divider between the photo panel and the writing side */
  const divX = photoX + photoW + Math.round(pad * 0.8);
  ctx.save();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.18)";
  ctx.lineWidth = Math.max(1, W * 0.0016);
  ctx.beginPath();
  ctx.moveTo(divX, pad);
  ctx.lineTo(divX, H - pad);
  ctx.stroke();
  ctx.restore();

  /* the same photo as a mini framed stamp, tucked into the top-right corner */
  const { width: imageW, height: imageH } = imageSize(image);
  const aspect = Math.max(0.5, Math.min(2, imageW / imageH));
  const margin = clampMargin(state.margin ?? DEFAULT_MARGIN);
  const bandFor = (w, h) => Math.max(1, Math.round((margin * Math.min(w, h)) / (1 - 2 * margin)));
  const maxMiniH = Math.round(H * 0.33);

  /* size the picture first, then grow the card by the band, so the band stays
     even and the photo is never letterboxed inside it */
  let miniPhotoW = Math.max(1, Math.round(W * 0.155 * (1 - 2 * margin)));
  let miniPhotoH = Math.max(1, Math.round(miniPhotoW / aspect));
  let miniBand = bandFor(miniPhotoW, miniPhotoH);
  if (miniPhotoH + miniBand * 2 > maxMiniH) {
    const fit = Math.max(0.1, (maxMiniH - miniBand * 2) / miniPhotoH);
    miniPhotoW = Math.max(1, Math.round(miniPhotoW * fit));
    miniPhotoH = Math.max(1, Math.round(miniPhotoH * fit));
    miniBand = bandFor(miniPhotoW, miniPhotoH);
  }
  const miniW = miniPhotoW + miniBand * 2;
  const miniH = miniPhotoH + miniBand * 2;
  const miniX = W - pad - miniW;
  const miniY = pad;
  drawFramedCard(ctx, state, image, { x: miniX, y: miniY, W: miniW, H: miniH });

  /* address rules under the stamp, where an address would be written */
  const lineStartX = divX + Math.round(pad * 0.9);
  const lineEndX = W - pad;
  const top = miniY + miniH + Math.round(pad * 0.6);
  const lines = 4;
  const gap = (H - pad - top) / lines;
  ctx.save();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.22)";
  ctx.lineWidth = Math.max(1, W * 0.0012);
  for (let i = 0; i < lines; i++) {
    const y = top + gap * (i + 0.5);
    ctx.beginPath();
    ctx.moveTo(lineStartX, y);
    ctx.lineTo(lineEndX, y);
    ctx.stroke();
  }
  ctx.restore();

  /* the cancellation mark straddles the corner stamp and the card beneath it */
  const ink = POSTMARK_DEFAULTS.color;
  drawPostmark(
    ctx,
    {
      ...POSTMARK_DEFAULTS,
      top: "AEROGRAMME",
      bottom: "AIR MAIL",
      line1: "POST CARD",
      line2: "",
      color: ink,
      opacity: 0.5,
      scale: 0.78,
      rotation: -14,
      x: (miniX + miniW * 0.12) / W,
      y: (miniY + miniH * 0.94) / H,
      bars: false,
    },
    W,
    H,
  );
}

/* state.postmarks always land above the photo and the paper, in every layout */
function drawPostmarkOverlay(ctx, state, W, H, selectedId) {
  for (const pm of state.postmarks || []) {
    drawPostmark(ctx, pm, W, H, { selected: selectedId === pm.id });
  }
}

function paintStamp(ctx, state, image, { selectedId = null, align = false } = {}) {
  const entry = LAYOUTS[state.layout] || LAYOUTS.cut;
  const { W, H } = entry.size(state, image);

  const transform = entry.draw(ctx, state, image, { align }) || null;

  ctx.save();
  if (transform) {
    ctx.translate(transform.x, transform.y);
    ctx.rotate(transform.rotation);
    ctx.translate(-transform.x, -transform.y);
  }
  drawPostmarkOverlay(ctx, state, W, H, selectedId);
  ctx.restore();
}

/* the four layouts: each sizes and paints its own card, and nothing else does */
export const LAYOUTS = {
  cut: { size: (state) => frameSize(state), draw: paintCutStamp },
  framed: { size: framedStampSize, draw: paintFramedStamp },
  polaroid: { size: polaroidStampSize, draw: paintPolaroidStamp },
  postcard: { size: postcardStampSize, draw: paintPostcardStamp },
};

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

/*
 * A picker miniature painted by the layout it advertises, so the thumbnails
 * cannot drift from real output. It draws the built-in sample gradient into a
 * square chip, scaled to fit; postmarks are left out because they would only
 * read as noise at this size.
 */
export function paintLayoutThumbnail(canvas, { layout, state = DEFAULT_STATE, size = 56 } = {}) {
  if (!canvas) return null;
  const known = LAYOUTS[layout] ? layout : "cut";
  const entry = LAYOUTS[known];
  const photo = createThumbImage();
  const thumbState = { ...DEFAULT_STATE, ...state, layout: known, postmarks: [] };

  const { W, H } = entry.size(thumbState, photo);
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, size, size);
  const fit = Math.min(size / W, size / H);
  ctx.save();
  ctx.translate((size - W * fit) / 2, (size - H * fit) / 2);
  ctx.scale(fit, fit);
  paintStamp(ctx, thumbState, photo);
  ctx.restore();
  return canvas;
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
export function pairLayout({
  scale = 1,
  gap = 0,
  bleedPx = 0,
  frameH = CANVAS_H,
  stampH = frameH,
} = {}) {
  const bleed = Math.max(0, Math.round(bleedPx));
  const paneW = Math.max(1, Math.round(CANVAS_W * scale));
  const paneH = Math.max(1, Math.round(frameH * scale));
  const stampPaneH = Math.max(1, Math.round(stampH * scale));
  const gapPx = Math.max(0, Math.round(Math.max(0, gap) * scale));
  return {
    width: paneW + bleed * 2,
    height: paneH + stampPaneH + gapPx + bleed * 2,
    paneW,
    paneH,
    stampPaneH,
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
  const { W, H } = frameSize(state);
  const stampSize = stampCanvasSize(state, image);
  /* "both" is the pair as one file: the stamp pane stacked over the photo pane */
  const stacked = kind === "both";
  /* framed, polaroid and postcard are whole cards, never a window in a photo */
  const card = state.layout !== "cut";
  const bleed = Math.max(0, Math.round(bleedPx));

  if (stacked) {
    const stampH = card ? (stampSize.H * CANVAS_W) / stampSize.W : H;
    const plan = pairLayout({ scale, gap, bleedPx: bleed, frameH: H, stampH });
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
    const paperState = card || state.bg === "paper" ? state : { ...state, bg: "paper" };
    if (!card || state.bg === "paper") {
      drawPaper(ctx, paperState.paper, 0, 0, out.width, out.height);
    }

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (card) {
      const stampScale = CANVAS_W / stampSize.W;
      ctx.save();
      ctx.scale(stampScale, stampScale);
      paintStamp(ctx, paperState, image);
      ctx.restore();
    } else {
      paintStamp(ctx, paperState, image, { align: true });
    }
    ctx.translate(0, stampH + Math.max(0, gap));
    paintPhoto(ctx, state, image, { pierce });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return out;
  }

  /* a cutout is the whole photo with a window in it, so trimming would crop it
     down to the window and drop the photo the window was cut from. A card
     layout is already the object, so it always exports whole. */
  let bounds;
  if (kind === "photo") {
    bounds = { x: 0, y: 0, w: W, h: H };
  } else if (card) {
    bounds = { x: 0, y: 0, w: stampSize.W, h: stampSize.H };
  } else {
    bounds = trim ? pieceBounds(state, { includePostmarks }) : { x: 0, y: 0, w: W, h: H };
  }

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

const mmToPx = (mm, dpi = PRINT_DPI) => (mm / 25.4) * dpi;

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
function drawCutMarks(ctx, x, y, w, h, gap, dpi) {
  const arm = Math.min(gap * 0.55, mmToPx(2.2, dpi));
  const offset = Math.min(gap * 0.16, mmToPx(0.6, dpi));

  ctx.save();
  ctx.strokeStyle = "rgba(20, 24, 23, 0.65)";
  ctx.lineWidth = Math.max(1, mmToPx(0.12, dpi));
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

export function printSheetCells(rows, cols, pageSize, gap, margin) {
  const rowCount = Math.max(1, Math.floor(rows));
  const columnCount = Math.max(1, Math.floor(cols));
  const cellW = (pageSize.width - margin * 2 - gap * (columnCount - 1)) / columnCount;
  const cellH = (pageSize.height - margin * 2 - gap * (rowCount - 1)) / rowCount;
  const gridW = cellW * columnCount + gap * (columnCount - 1);
  const gridH = cellH * rowCount + gap * (rowCount - 1);
  const x0 = (pageSize.width - gridW) / 2;
  const y0 = (pageSize.height - gridH) / 2;

  return Array.from({ length: rowCount * columnCount }, (_, index) => {
    const row = Math.floor(index / columnCount);
    const col = index % columnCount;
    return {
      x: x0 + col * (cellW + gap),
      y: y0 + row * (cellH + gap),
      width: cellW,
      height: cellH,
    };
  });
}

export function renderSheet({
  state,
  image,
  layout = "2x3",
  gapMm = 6,
  cutMarks = false,
  dpi = PRINT_DPI,
}) {
  const layouts = {
    "2x3": { rows: 3, cols: 2 },
    "3x4": { rows: 4, cols: 3 },
  };
  const { rows, cols } = layouts[layout] || layouts["2x3"];
  const pageW = Math.round(mmToPx(PAGE_SIZES.a4.mmW, dpi));
  const pageH = Math.round(mmToPx(PAGE_SIZES.a4.mmH, dpi));
  const gap = mmToPx(gapMm, dpi);
  const margin = mmToPx(SHEET_MARGIN_MM, dpi);
  const cells = printSheetCells(rows, cols, { width: pageW, height: pageH }, gap, margin);
  const stampSize = stampCanvasSize(state, image);
  const bounds =
    state.layout !== "cut"
      ? { x: 0, y: 0, w: stampSize.W, h: stampSize.H }
      : pieceBounds(state, { includePostmarks: true });

  const out = document.createElement("canvas");
  out.width = pageW;
  out.height = pageH;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("print-sheet-context-unavailable");

  /* The page is white so transparent areas in the stamp stay printable. */
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);

  const scale = Math.min(cells[0].width / bounds.w, cells[0].height / bounds.h);
  const tile = renderExportCanvas({
    state: { ...state, bg: "clear" },
    image,
    kind: "stamp",
    trim: true,
    scale,
  });

  for (const cell of cells) {
    const x = cell.x + (cell.width - tile.width) / 2;
    const y = cell.y + (cell.height - tile.height) / 2;
    ctx.drawImage(tile, x, y);
    if (cutMarks) drawCutMarks(ctx, x, y, tile.width, tile.height, gap, dpi);
  }

  return {
    canvas: out,
    plan: { dpi, rows, cols, count: cells.length, gapMm, page: "a4", label: "A4" },
  };
}
