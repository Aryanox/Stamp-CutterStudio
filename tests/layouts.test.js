import test from "node:test";
import assert from "node:assert/strict";

import {
  CANVAS_W,
  DEFAULT_STATE,
  LAYOUT_IDS,
  MAX_LAYOUT_PX,
  POSTCARD_H,
  POSTCARD_W,
  frameSize,
  framedStampSize,
  polaroidStampSize,
  postcardStampSize,
  stampCanvasSize,
} from "../src/lib/stamp.js";

/* the size helpers are pure, so the layouts are covered without a canvas */

const photo = { width: 400, height: 300 };

test("the four layouts are registered and the default is still cut", () => {
  assert.deepEqual(LAYOUT_IDS, ["cut", "framed", "polaroid", "postcard"]);
  assert.equal(DEFAULT_STATE.layout, "cut");
});

test("cut keeps the saved frame ratio", () => {
  assert.deepEqual(frameSize({ ...DEFAULT_STATE, ratio: 1 }), { W: CANVAS_W, H: CANVAS_W });
  const wide = frameSize({ ...DEFAULT_STATE, ratio: 16 / 9 });
  assert.equal(wide.W, CANVAS_W);
  assert.equal(wide.H, 608);
});

test("framed adds a uniform paper band around the photo", () => {
  const size = framedStampSize({ ...DEFAULT_STATE, margin: 0.1 }, photo);
  assert.deepEqual(
    { W: size.W, H: size.H },
    { W: 476, H: 376 },
    "a 4:3 photo at a 10% band becomes a 4:3 card with a band on every side",
  );
  assert.deepEqual(
    { x: size.innerX, y: size.innerY, w: size.innerW, h: size.innerH },
    { x: 38, y: 38, w: 400, h: 300 },
    "the picture is untouched and the band is the same on top and side",
  );
  assert.equal(size.innerX, size.innerY);
});

test("polaroid adds thin sides, a deep band and shadow padding", () => {
  const size = polaroidStampSize({ ...DEFAULT_STATE, margin: 0.1 }, photo);
  assert.equal(size.W, 514);
  assert.equal(size.H, 462);
  assert.equal(size.innerW, 400);
  assert.equal(size.innerH, 300);
  assert.equal(size.band, 88);
  assert.equal(size.pad, 17);
});

test("postcard is a fixed 3:2 landscape card whatever the photo is", () => {
  for (const image of [photo, { width: 4000, height: 1000 }, { width: 100, height: 100 }]) {
    assert.deepEqual(postcardStampSize(DEFAULT_STATE, image), {
      W: POSTCARD_W,
      H: POSTCARD_H,
    });
  }
});

test("stampCanvasSize dispatches to the active layout", () => {
  const image = photo;
  assert.deepEqual(stampCanvasSize({ ...DEFAULT_STATE, ratio: 1 }, image), {
    W: CANVAS_W,
    H: CANVAS_W,
  });
  assert.equal(stampCanvasSize({ ...DEFAULT_STATE, layout: "framed", margin: 0.1 }, image).W, 476);
  assert.equal(
    stampCanvasSize({ ...DEFAULT_STATE, layout: "polaroid", margin: 0.1 }, image).W,
    514,
  );
  assert.equal(stampCanvasSize({ ...DEFAULT_STATE, layout: "postcard" }, image).W, POSTCARD_W);
});

test("a big upload never asks for a card bigger than the layout cap", () => {
  const huge = { width: 6000, height: 4000 };
  for (const layout of ["framed", "polaroid"]) {
    const { W, H } = stampCanvasSize({ ...DEFAULT_STATE, layout }, huge);
    assert.ok(Math.max(W, H) <= MAX_LAYOUT_PX, `${layout} stays inside ${MAX_LAYOUT_PX} px`);
    assert.ok(W > 0 && H > 0);
  }

  /*
   * The cap is sized for the widest border, so that sliding Border grows the
   * paper without rescaling the photo. A 12% band therefore lands smaller than
   * the bare cap — the headroom is what keeps the picture still.
   */
  const capped = framedStampSize({ ...DEFAULT_STATE, margin: 0.12 }, huge);
  assert.ok(capped.W <= MAX_LAYOUT_PX && capped.H <= MAX_LAYOUT_PX);
  assert.deepEqual(
    { W: capped.W, H: capped.H, band: capped.band },
    { W: 1959, H: 1419, band: 170 },
  );
  assert.equal(capped.innerW, 1619);
  assert.equal(capped.innerH, 1079);
  assert.equal(capped.innerX, 170);
  assert.equal(capped.innerY, 170);

  /* and the photo itself does not change size as Border moves */
  const narrow = framedStampSize({ ...DEFAULT_STATE, margin: 0.03 }, huge);
  const wide = framedStampSize({ ...DEFAULT_STATE, margin: 0.2 }, huge);
  assert.equal(narrow.innerW, wide.innerW);
  assert.equal(narrow.innerH, wide.innerH);
  assert.ok(wide.W > narrow.W);
});
