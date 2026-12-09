import test from "node:test";
import assert from "node:assert/strict";

import {
  CANVAS_H,
  CANVAS_W,
  DEFAULT_STATE,
  clampCenter,
  clampUnit,
  cutHandles,
  framedStampSize,
  geometry,
  hitsPiece,
  perfGrid,
  pieceBounds,
  postmarkLayout,
  printSheetCells,
  sheetPlan,
} from "../src/lib/stamp.js";

const near = (actual, expected, tolerance = 0.001) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );

test("framed stamp keeps the photo intact inside a uniform paper band", () => {
  const size = framedStampSize({ ...DEFAULT_STATE, margin: 0.1 }, { width: 400, height: 300 });
  assert.equal(size.W, 476);
  assert.equal(size.H, 376);
  assert.equal(size.innerX, 38);
  assert.equal(size.innerY, 38);
  assert.equal(size.innerW, 400);
  assert.equal(size.innerH, 300);
  near(size.innerW / size.innerH, 400 / 300);
});

test("perforations keep one pitch around the piece, with a hole on each corner", () => {
  for (const shape of [0.2, 0.5, 0.75, 1, 1.3333, 5]) {
    for (const perf of [3, 7, 14]) {
      const g = geometry({ ...DEFAULT_STATE, shape, perf });
      const { a, b, pitch } = perfGrid(g.sw, g.sh, g.r);

      assert.ok(a >= 1 && b >= 1, "every edge carries at least one gap");
      assert.ok(a % 1 === 0 && b % 1 === 0, "hole counts are whole numbers");
      /* whole counts on both edges means the corners land on holes */
      near((g.sw / a + g.sh / b) / 2, pitch, 1e-9);
      /* the two edges share a pitch to well under a pixel */
      assert.ok(
        Math.abs(g.sw / a - g.sh / b) < 0.5,
        `edge pitches differ by ${Math.abs(g.sw / a - g.sh / b)} px`,
      );
    }
  }
});

test("clampUnit pins values to the 0..1 range", () => {
  assert.equal(clampUnit(-3), 0);
  assert.equal(clampUnit(0.42), 0.42);
  assert.equal(clampUnit(7), 1);
});

test("geometry keeps the cut window inside the frame at every size and shape", () => {
  for (const shape of [0.2, 0.5, 0.75, 1, 1.3333, 5]) {
    for (const size of [0.1, 0.42, 0.92]) {
      for (const cx of [0, 0.5, 1]) {
        for (const cy of [0, 0.5, 1]) {
          const g = geometry({ ...DEFAULT_STATE, shape, size, cx, cy });
          assert.ok(g.sw > 0 && g.sh > 0, "stamp has a positive size");
          assert.ok(g.hx - g.sw / 2 >= g.m - 0.001, "left edge stays inside the margin");
          assert.ok(g.hx + g.sw / 2 <= CANVAS_W - g.m + 0.001, "right edge stays inside");
          assert.ok(g.hy - g.sh / 2 >= g.m - 0.001, "top edge stays inside");
          assert.ok(g.hy + g.sh / 2 <= CANVAS_H - g.m + 0.001, "bottom edge stays inside");
        }
      }
    }
  }
});

test("clampCenter turns a canvas point back into the centre of the cut window", () => {
  const state = { ...DEFAULT_STATE };
  const g = geometry(state);
  const { cx, cy } = clampCenter(state, g.hx, g.hy);
  near(cx, state.cx);
  near(cy, state.cy);

  assert.deepEqual(clampCenter(state, -5000, -5000), { cx: 0, cy: 0 });
  assert.deepEqual(clampCenter(state, 9999, 9999), { cx: 1, cy: 1 });
});

test("postmarkLayout follows position, width and scale", () => {
  const pm = { x: 0.5, y: 0.5, scale: 1 };
  const base = postmarkLayout(pm);
  near(base.cx, CANVAS_W / 2);
  near(base.cy, CANVAS_H / 2);

  const moved = postmarkLayout({ ...pm, x: 0.25, y: 0.75 });
  near(moved.cx, CANVAS_W * 0.25);
  near(moved.cy, CANVAS_H * 0.75);

  const bigger = postmarkLayout({ ...pm, scale: 2 });
  near(bigger.r, base.r * 2);
});

test("pieceBounds trims to the stamp and stays inside the canvas", () => {
  const state = { ...DEFAULT_STATE, rotation: 15 };
  const bounds = pieceBounds(state);
  assert.ok(bounds.w >= 1 && bounds.h >= 1);
  assert.ok(bounds.x >= 0 && bounds.y >= 0);
  assert.ok(bounds.x + bounds.w <= CANVAS_W);
  assert.ok(bounds.y + bounds.h <= CANVAS_H);

  const g = geometry(state);
  assert.ok(bounds.w <= g.sw * 2 + 40, "trim box is close to the stamp, not the frame");
});

test("pieceBounds grows to cover a postmark when asked", () => {
  const state = { ...DEFAULT_STATE, cx: 0.5, cy: 0.5 };
  const stampOnly = pieceBounds(state);
  const withMark = pieceBounds(
    { ...state, postmarks: [{ x: 0.05, y: 0.05, scale: 2, rotation: 0 }] },
    { includePostmarks: true },
  );
  assert.ok(withMark.x <= stampOnly.x);
  assert.ok(withMark.y <= stampOnly.y);
  assert.ok(withMark.w >= stampOnly.w);
});

test("cutHandles reports the four corners of the rotated cut window", () => {
  const state = { ...DEFAULT_STATE, rotation: 0 };
  const g = geometry(state);
  const handles = cutHandles(state);
  assert.equal(handles.length, 4);
  near(handles[0].x, g.hx - g.sw / 2);
  near(handles[0].y, g.hy - g.sh / 2);
  near(handles[2].x, g.hx + g.sw / 2);
  near(handles[2].y, g.hy + g.sh / 2);

  const turned = cutHandles({ ...state, rotation: 30 });
  const distances = turned.map((h) => Math.hypot(h.x - g.hx, h.y - g.hy));
  distances.forEach((d) => near(d, Math.hypot(g.sw / 2, g.sh / 2), 0.01));
});

test("sheetPlan fits the whole grid on the page", () => {
  for (const page of ["a4", "letter"]) {
    for (const mm of [20, 40, 90]) {
      for (const aspect of [0.5, 0.75, 1, 1.5]) {
        const plan = sheetPlan({ page, mm, aspect });
        const wide = plan.cols * plan.tileW + (plan.cols - 1) * plan.gapPx;
        const tall = plan.rows * plan.tileH + (plan.rows - 1) * plan.gapPx;
        assert.ok(plan.count === plan.cols * plan.rows);
        assert.ok(plan.x0 >= 0 && plan.x0 + wide <= plan.pageW + 0.5);
        assert.ok(plan.y0 >= 0 && plan.y0 + tall <= plan.pageH + 0.5);
        assert.ok(plan.tileMm <= mm + 0.001);
      }
    }
  }
});

test("sheetPlan reports when it had to shrink the tiles", () => {
  const relaxed = sheetPlan({ page: "a4", mm: 20, aspect: 1 });
  assert.equal(relaxed.clamped, false);

  const tight = sheetPlan({ page: "a4", mm: 90, aspect: 4 });
  assert.equal(tight.clamped, true);
  assert.ok(tight.tileMm < 90);
});

test("printSheetCells fits a fixed grid inside the page without overlaps", () => {
  const pageSize = { width: 800, height: 1000 };
  const gap = 20;
  const margin = 30;
  for (const [rows, cols, count] of [
    [3, 2, 6],
    [4, 3, 12],
  ]) {
    const cells = printSheetCells(rows, cols, pageSize, gap, margin);
    assert.equal(cells.length, count);
    cells.forEach((cell) => {
      assert.ok(cell.x >= margin - 0.001 && cell.y >= margin - 0.001);
      assert.ok(cell.x + cell.width <= pageSize.width - margin + 0.001);
      assert.ok(cell.y + cell.height <= pageSize.height - margin + 0.001);
    });
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i];
        const b = cells[j];
        const separate =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y;
        assert.equal(separate, true, "cells do not overlap");
      }
    }
  }
});

test("hitsPiece only accepts presses inside the cut window", () => {
  const state = { ...DEFAULT_STATE, rotation: 0 };
  const g = geometry(state);
  assert.equal(hitsPiece(state, g.hx, g.hy), true, "centre is inside");
  assert.equal(hitsPiece(state, g.hx + g.sw / 2 - 1, g.hy), true, "just inside the edge");
  assert.equal(hitsPiece(state, g.hx + g.sw / 2 + 2, g.hy), false, "just outside the edge");
  assert.equal(hitsPiece(state, 4, 4), false, "the corner of the photo is not the window");

  /* the window turns with the stamp, so the probe point turns with it */
  const turned = { ...state, rotation: 90 };
  const gt = geometry(turned);
  assert.equal(hitsPiece(turned, gt.hx, gt.hy + gt.sw / 2 - 2), true);
  assert.equal(hitsPiece(turned, gt.hx, gt.hy + gt.sw / 2 + 4), false);
});
