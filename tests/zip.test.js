import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

import { crc32, zipStore } from "../src/lib/zip.js";

const bytes = (text) => new TextEncoder().encode(text);

/* walk the archive the way an unzip tool would, and hand back what it found */
const readZip = (zip) => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50, "end of central directory record");

  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralStart = view.getUint32(eocd + 16, true);
  assert.equal(centralStart + centralSize, eocd, "central directory ends where the record starts");

  const entries = [];
  let at = centralStart;
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50, "central directory header");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, "local header signature");
    const localNameLen = view.getUint16(localOffset + 26, true);
    const dataStart = localOffset + 30 + localNameLen;
    const data = zip.subarray(dataStart, dataStart + size);
    assert.equal(method, 0, "stored, not deflated");
    assert.equal(view.getUint32(localOffset + 18, true), size, "local size matches");

    entries.push({ name, flags, crc, size, data: new TextDecoder().decode(data), raw: data });
    at += 46 + nameLen;
  }
  return entries;
};

test("zipStore writes an archive a reader can walk", () => {
  const stamp = bytes("first file");
  const cutout = bytes("");
  const zip = zipStore(
    [
      { name: "stamp.png", data: stamp },
      { name: "cutout.png", data: cutout },
    ],
    new Date(2024, 7, 12, 10, 30, 0),
  );

  const entries = readZip(zip);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["stamp.png", "cutout.png"],
  );
  assert.equal(entries[0].data, "first file");
  assert.equal(entries[1].data, "");
  assert.equal(entries[1].size, 0);
  assert.equal(entries[1].crc, 0);
});

test("zipStore records the CRC32 of the real bytes", () => {
  const data = bytes("a PNG that is not really a PNG");
  const [entry] = readZip(zipStore([{ name: "one.png", data }]));
  assert.equal(entry.crc, zlib.crc32(Buffer.from(data)));
  assert.equal(entry.crc, crc32(data));
});

test("zipStore marks names as UTF-8 and round-trips them", () => {
  const [entry] = readZip(zipStore([{ name: "fotó-ñ.png", data: bytes("x") }]));
  assert.equal(entry.flags & 0x0800, 0x0800);
  assert.equal(entry.name, "fotó-ñ.png");
});

test("zipStore refuses an empty archive", () => {
  assert.throws(() => zipStore([]), /at least one entry/);
});
