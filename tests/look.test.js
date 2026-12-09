import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_STATE, POSTMARK_DEFAULTS } from "../src/lib/stamp.js";
import { decodeLook, encodeLook, sanitizeLook } from "../src/lib/look.js";

test("sanitizeLook rebuilds a default state from nothing", () => {
  assert.deepEqual(sanitizeLook(null), DEFAULT_STATE);
  assert.deepEqual(sanitizeLook(undefined), DEFAULT_STATE);
  assert.deepEqual(sanitizeLook({}), DEFAULT_STATE);
  assert.deepEqual(sanitizeLook("nonsense"), DEFAULT_STATE);
  assert.deepEqual(sanitizeLook([1, 2, 3]), DEFAULT_STATE);
});

test("sanitizeLook keeps a look the panel could have produced", () => {
  const look = {
    ratio: 16 / 9,
    shape: 1.25,
    size: 0.31,
    perf: 9,
    teeth: 11,
    teethSize: 62,
    rotation: -12,
    paper: "#cdb592",
    bg: "clear",
    layout: "framed",
    margin: 0.12,
    cx: 0.2,
    cy: 0.8,
    caption: "",
    frame: { zoom: 2.1, rotate: 4, flipX: true },
    tone: { brightness: 120, contrast: 88, saturation: 160 },
    edge: { color: "#ffffff", strength: 80, width: 35 },
    label: { ...DEFAULT_STATE.label },
    postmarks: [],
  };
  assert.deepEqual(sanitizeLook(look), look);
});

test("sanitizeLook defaults fields missing from an older look", () => {
  const look = sanitizeLook({ size: 0.55 });
  assert.equal(look.layout, "cut");
  assert.equal(look.margin, DEFAULT_STATE.margin);
  assert.equal(look.caption, "");
  assert.deepEqual(look.label, DEFAULT_STATE.label);
});

test("sanitizeLook accepts every known layout and rejects an unknown one", () => {
  for (const layout of ["cut", "framed", "polaroid", "postcard"]) {
    assert.equal(sanitizeLook({ layout }).layout, layout);
  }
  for (const layout of ["sticker", "framed ", 42, null]) {
    assert.equal(sanitizeLook({ layout }).layout, "cut");
  }
});

test("sanitizeLook caps the caption at 40 characters", () => {
  const look = sanitizeLook({ caption: "C".repeat(80) });
  assert.equal(look.caption.length, 40);
  assert.equal(sanitizeLook({ caption: 42 }).caption, "");
});

test("sanitizeLook truncates denomination text and rejects non-boolean visibility", () => {
  const look = sanitizeLook({
    label: {
      value: "123456789012345",
      country: "COUNTRY NAME TOO LONG",
      show: "true",
    },
  });
  assert.equal(look.label.value, "123456789012");
  assert.equal(look.label.country, "COUNTRY NAME");
  assert.equal(look.label.show, false);
});

test("sanitizeLook clamps numbers a look could not have produced", () => {
  const look = sanitizeLook({
    margin: 8,
    size: 900,
    perf: -4,
    rotation: 720,
    shape: 0.01,
    cx: -3,
    cy: 4,
    frame: { zoom: 99, rotate: -300 },
    tone: { brightness: 0, contrast: 400, saturation: -20 },
    edge: { color: "red", strength: 400, width: -8 },
  });
  assert.equal(look.size, 0.7);
  assert.equal(look.perf, 3);
  assert.equal(look.rotation, 45);
  assert.equal(look.shape, 0.4);
  assert.equal(look.cx, 0);
  assert.equal(look.cy, 1);
  assert.equal(look.margin, 0.28);
  assert.equal(look.frame.zoom, 3);
  assert.equal(look.frame.rotate, -15);
  assert.equal(look.tone.brightness, 50);
  assert.equal(look.tone.contrast, 150);
  assert.equal(look.tone.saturation, 0);
  assert.equal(look.edge.color, "auto");
  assert.equal(look.edge.strength, 100);
  assert.equal(look.edge.width, 0);

  assert.equal(sanitizeLook({ margin: 0.01 }).margin, 0.02);
});

test("sanitizeLook rejects values of the wrong type", () => {
  const look = sanitizeLook({
    size: Number.NaN,
    perf: "not a number",
    paper: "red",
    bg: "weird",
    frame: { flipX: "yes" },
    tone: { brightness: Infinity },
    edge: { color: "chartreuse", strength: "lots" },
  });
  assert.equal(look.size, DEFAULT_STATE.size);
  assert.equal(look.perf, DEFAULT_STATE.perf);
  assert.equal(look.paper, DEFAULT_STATE.paper);
  assert.equal(look.bg, "paper");
  assert.equal(look.frame.flipX, false);
  assert.equal(look.tone.brightness, DEFAULT_STATE.tone.brightness);
  assert.equal(look.edge.color, "auto");
  assert.equal(look.edge.strength, DEFAULT_STATE.edge.strength);
});

test("sanitizeLook accepts numeric strings and short hex colours", () => {
  const look = sanitizeLook({ size: "0.5", cx: "0.25", paper: "#fff" });
  assert.equal(look.size, 0.5);
  assert.equal(look.cx, 0.25);
  assert.equal(look.paper, "#fff");
});

test("sanitizeLook keeps an alpha channel on colours", () => {
  const look = sanitizeLook({ paper: "#f8f6f180", edge: { color: "#12ab34cd" } });
  assert.equal(look.paper, "#f8f6f180");
  assert.equal(look.edge.color, "#12ab34cd");

  const short = sanitizeLook({ paper: "#abc8" });
  assert.equal(short.paper, "#abc8");
});

test("sanitizeLook drops keys it does not know", () => {
  const look = sanitizeLook({ ...DEFAULT_STATE, junk: true, __proto__: { evil: 1 } });
  assert.deepEqual(Object.keys(look).sort(), Object.keys(DEFAULT_STATE).sort());
  assert.equal(look.junk, undefined);
});

test("sanitizeLook caps and repairs postmarks", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    id: `pm-${i}`,
    x: -1,
    y: 12,
    opacity: 9,
    scale: 0,
    rotation: 400,
    color: "nope",
    bars: "yes",
    top: "T".repeat(200),
    line1: 42,
  }));
  const look = sanitizeLook({ postmarks: many });
  assert.equal(look.postmarks.length, 12);
  const [first] = look.postmarks;
  assert.equal(first.id, "pm-0");
  assert.equal(first.x, 0);
  assert.equal(first.y, 1);
  assert.equal(first.opacity, 1);
  assert.equal(first.scale, 0.4);
  assert.equal(first.rotation, 180);
  assert.equal(first.color, POSTMARK_DEFAULTS.color);
  assert.equal(first.bars, false);
  assert.equal(first.top.length, 60);
  assert.equal(first.line1, POSTMARK_DEFAULTS.line1);
});

test("sanitizeLook leaves missing postmark ids for the caller to fill in", () => {
  const look = sanitizeLook({ postmarks: [{}, { id: "kept" }] });
  assert.equal(look.postmarks[0].id, null);
  assert.equal(look.postmarks[1].id, "kept");
});

test("encodeLook and decodeLook survive a round trip", () => {
  const look = sanitizeLook({
    size: 0.55,
    cx: 0.31,
    postmarks: [{ id: "a", top: "AIR MAIL", line1: "ZÜRICH" }],
  });
  assert.deepEqual(decodeLook(encodeLook(look)), look);
});

test("decodeLook refuses anything that is not a look", () => {
  assert.equal(decodeLook(""), null);
  assert.equal(decodeLook("%%%"), null);
  assert.equal(decodeLook(encodeLook("just a string")), "just a string");
  assert.deepEqual(sanitizeLook(decodeLook(encodeLook("just a string"))), DEFAULT_STATE);
});
