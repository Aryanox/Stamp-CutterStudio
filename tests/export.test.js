import test from "node:test";
import assert from "node:assert/strict";

import { CANVAS_H, CANVAS_W, pairLayout } from "../src/lib/stamp.js";

test("pairLayout stacks two full panes with no gap by default", () => {
  const plan = pairLayout({ scale: 1 });
  assert.equal(plan.width, CANVAS_W);
  assert.equal(plan.height, CANVAS_H * 2);
  assert.equal(plan.paneH, CANVAS_H);
  assert.equal(plan.gapPx, 0);
});

test("the share size is a real 1080 x 2700 export", () => {
  const plan = pairLayout({ scale: 1080 / CANVAS_W });
  assert.equal(plan.width, CANVAS_W);
  assert.equal(plan.height, CANVAS_H * 2);
});

test("a gap adds paper between the panes and scales with the export", () => {
  const one = pairLayout({ scale: 1, gap: 40 });
  const two = pairLayout({ scale: 2, gap: 40 });
  assert.equal(one.gapPx, 40);
  assert.equal(two.gapPx, 80);
  assert.equal(one.height, CANVAS_H * 2 + 40);
  assert.equal(two.height, two.paneH * 2 + 80, "the gap scales with the panes");
});

test("bleed grows the frame on every side without moving the panes", () => {
  const plan = pairLayout({ scale: 1, gap: 0, bleedPx: 10 });
  assert.equal(plan.width, CANVAS_W + 20);
  assert.equal(plan.height, CANVAS_H * 2 + 20);
  assert.equal(plan.bleed, 10);
});

test("pairLayout never returns a zero or negative dimension", () => {
  for (const scale of [0.0001, 0.5, 1, 3]) {
    for (const gap of [-50, 0, 80]) {
      const plan = pairLayout({ scale, gap });
      assert.ok(plan.width >= 1, "width stays positive");
      assert.ok(plan.height >= plan.paneH * 2, "height covers both panes");
      assert.ok(plan.gapPx >= 0, "a negative gap is treated as none");
    }
  }
});
