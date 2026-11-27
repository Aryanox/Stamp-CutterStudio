/*
 * A one-file zip writer for the "both exports" case. PNGs are already
 * compressed, so entries are stored rather than deflated and the real work is
 * the CRC32 and the header records. Keeping it here costs ~90 lines instead of
 * a dependency, and the tests can read the bytes back to prove it is valid.
 *
 * Limitations on purpose: stored entries only, no zip64, so this is fine for a
 * handful of image files and refuses to guess at anything larger.
 */

const UTF8_FLAG = 0x0800;
const MAX_ENTRIES = 0xffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/* MS-DOS date and time, the only clock the format has */
const dosStamp = (date) => ({
  time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
  date:
    ((Math.max(1980, date.getFullYear()) - 1980) << 9) |
    ((date.getMonth() + 1) << 5) |
    date.getDate(),
});

const localHeader = ({ time, date, crc, size, nameLen }) => {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true); // version needed to extract
  view.setUint16(6, UTF8_FLAG, true);
  view.setUint16(8, 0, true); // stored, no compression
  view.setUint16(10, time, true);
  view.setUint16(12, date, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, nameLen, true);
  view.setUint16(28, 0, true); // no extra field
  return bytes;
};

const centralHeader = ({ time, date, crc, size, nameLen, offset }) => {
  const bytes = new Uint8Array(46);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true); // version made by
  view.setUint16(6, 20, true); // version needed
  view.setUint16(8, UTF8_FLAG, true);
  view.setUint16(10, 0, true); // stored
  view.setUint16(12, time, true);
  view.setUint16(14, date, true);
  view.setUint32(16, crc, true);
  view.setUint32(20, size, true);
  view.setUint32(24, size, true);
  view.setUint16(28, nameLen, true);
  view.setUint32(42, offset, true); // where the local header sits
  return bytes;
};

const endRecord = ({ count, size, offset }) => {
  const bytes = new Uint8Array(22);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return bytes;
};

/* entries: [{ name, data: Uint8Array }] -> the bytes of a .zip file */
export function zipStore(entries, date = new Date()) {
  if (!entries.length) throw new Error("zipStore needs at least one entry");
  if (entries.length > MAX_ENTRIES) throw new Error("zipStore is limited to 65535 entries");

  const encoder = new TextEncoder();
  const stamp = dosStamp(date);
  const names = entries.map((entry) => encoder.encode(entry.name));
  const crcs = entries.map((entry) => crc32(entry.data));

  let offset = 0;
  const locals = [];
  entries.forEach((entry, index) => {
    const header = localHeader({
      ...stamp,
      crc: crcs[index],
      size: entry.data.length,
      nameLen: names[index].length,
    });
    locals.push({ header, offset });
    offset += header.length + names[index].length + entry.data.length;
  });

  const centralStart = offset;
  const centrals = entries.map((entry, index) =>
    centralHeader({
      ...stamp,
      crc: crcs[index],
      size: entry.data.length,
      nameLen: names[index].length,
      offset: locals[index].offset,
    }),
  );
  const centralSize = centrals.reduce(
    (sum, header, index) => sum + header.length + names[index].length,
    0,
  );

  const out = new Uint8Array(centralStart + centralSize + 22);
  let at = 0;
  entries.forEach((entry, index) => {
    out.set(locals[index].header, at);
    at += locals[index].header.length;
    out.set(names[index], at);
    at += names[index].length;
    out.set(entry.data, at);
    at += entry.data.length;
  });
  entries.forEach((entry, index) => {
    out.set(centrals[index], at);
    at += centrals[index].length;
    out.set(names[index], at);
    at += names[index].length;
  });
  out.set(endRecord({ count: entries.length, size: centralSize, offset: centralStart }), at);
  return out;
}
