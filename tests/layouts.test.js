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

test("framed takes its size from the photo plus an even margin", () => {
  const size = framedStampSize({ ...DEFAULT_STATE, margin: 0.1 }, photo);
  assert.deepEqual(
    { W: size.W, H: size.H },
    { W: 500, H: 375 },
    "a 4:3 photo at a 10% margin becomes a 4:3 card",
  );
  assert.deepEqual(
    { x: size.innerX, y: size.innerY, w: size.innerW, h: size.innerH },
    { x: 50, y: 37.5, w: 400, h: 300 },
  );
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
  assert.equal(stampCanvasSize({ ...DEFAULT_STATE, layout: "framed", margin: 0.1 }, image).W, 500);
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

  /* the exact framed cap: 6000 px wide at a 12% margin fits 2400 exactly */
  const capped = framedStampSize({ ...DEFAULT_STATE, margin: 0.12 }, huge);
  assert.equal(capped.W, MAX_LAYOUT_PX);
  assert.equal(capped.H, 1600);
  assert.equal(capped.innerW, 1824);
  assert.equal(capped.innerH, 1216);
  assert.equal(capped.innerX, 288);
  assert.equal(capped.innerY, 192);
});
