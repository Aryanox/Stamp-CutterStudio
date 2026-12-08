import test from "node:test";
import assert from "node:assert/strict";

import {
  COALESCE_MS,
  MAX_HISTORY,
  describeChange,
  jumpStep,
  recordStep,
  redoStep,
  undoStep,
} from "../src/lib/history.js";

const state = (cx) => ({ cx });

test("describeChange names the fields that moved", () => {
  assert.equal(describeChange({ label: {} }, { label: { show: true } }), "Stamp label");
  assert.equal(
    describeChange({ layout: "cut", margin: 0.1 }, { layout: "framed", margin: 0.15 }),
    "Layout + Frame margin",
  );
  assert.equal(describeChange({ caption: "" }, { caption: "Hello" }), "Caption");
  assert.equal(describeChange(state(0.2), state(0.6)), "Position");
  assert.equal(describeChange({ cx: 0.2, cy: 0.2 }, { cx: 0.6, cy: 0.6 }), "Position");
  assert.equal(
    describeChange({ cx: 0.2, rotation: 0 }, { cx: 0.6, rotation: 10 }),
    "Position + Stamp rotation",
  );
  assert.equal(describeChange(state(1), state(1)), "Change");
});

test("recordStep stores the state before the edit", () => {
  const before = state(0.2);
  const result = recordStep({ past: [], future: [], state: before, label: "Position" });
  assert.equal(result.recorded, true);
  assert.deepEqual(result.future, [], "a new edit clears the redo stack");
  assert.equal(result.past.length, 1);
  assert.equal(result.past[0].state, before);
  assert.equal(result.past[0].label, "Position");
});

test("a coalesced step inside the gesture window keeps one entry", () => {
  const first = recordStep({ state: state(0.1), label: "Position" });
  const second = recordStep({
    past: first.past,
    future: [],
    state: state(0.2),
    label: "Position",
    coalesce: true,
    gap: COALESCE_MS - 100,
  });
  assert.equal(second.recorded, false);
  assert.equal(second.past.length, 1, "the drag is still one step");

  const later = recordStep({
    past: second.past,
    future: [],
    state: state(0.3),
    label: "Position",
    coalesce: true,
    gap: COALESCE_MS + 100,
  });
  assert.equal(later.recorded, true, "a pause starts a new step");
  assert.equal(later.past.length, 2);
});

test("undo and redo walk the same step back and forth", () => {
  const start = state(0.1);
  const changed = state(0.5);
  const past = [{ state: start, label: "Position" }];

  const undone = undoStep({ past, future: [], current: changed });
  assert.equal(undone.state, start);
  assert.equal(undone.past.length, 0);
  assert.equal(undone.future.length, 1);
  assert.equal(undone.future[0].state, changed);

  const redone = redoStep({ past: undone.past, future: undone.future, current: undone.state });
  assert.equal(redone.state, changed);
  assert.equal(redone.past.length, 1);
  assert.equal(redone.future.length, 0);
});

test("undo on an empty stack and redo on an empty future do nothing", () => {
  assert.equal(undoStep({ past: [], future: [], current: state(0.5) }), null);
  assert.equal(redoStep({ past: [], future: [], current: state(0.5) }), null);
});

test("jumpStep takes back everything above the chosen row", () => {
  const a = state(0.1);
  const b = state(0.2);
  const c = state(0.3);
  const past = [
    { state: a, label: "Step A" },
    { state: b, label: "Step B" },
    { state: c, label: "Step C" },
  ];
  const jumped = jumpStep({ past, future: [], current: state(0.4), index: 0 });
  assert.equal(jumped.state, a);
  assert.equal(jumped.past.length, 0);
  assert.equal(jumped.future.length, 3, "the later steps wait in the redo stack");
  assert.deepEqual(jumped.future[0].state, state(0.4), "current state is the first redo");
  assert.equal(jumpStep({ past, future: [], current: state(0.4), index: 9 }), null);
});

test("the stack stops growing at the limit and drops the oldest steps", () => {
  let past = [];
  for (let i = 0; i < MAX_HISTORY + 10; i++) {
    past = recordStep({ past, future: [], state: state(i), label: `Step ${i}` }).past;
  }
  assert.equal(past.length, MAX_HISTORY);
  assert.equal(past[0].label, `Step ${MAX_HISTORY + 9 - (MAX_HISTORY - 1)}`);
});
