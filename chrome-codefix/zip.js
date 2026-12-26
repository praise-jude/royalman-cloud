// A small .zip writer (files stored without compression, UTF-8 names) for "Download all fixed files".
// makeZip([{ name, text }]) → Blob. No libraries, nothing leaves the computer.
(function (root) {
  const TABLE = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  // A safe path inside the zip: forward slashes, no leading slash, no "..", no drive letters.
  const clean = (p) => String(p).replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== ".." && !/^[A-Za-z]:$/.test(s)).join("/").slice(0, 200) || "file.txt";
  function makeZip(files, when = new Date()) {
    const enc = new TextEncoder();
    const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
    const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
    const parts = [], central = [], used = new Set();
    let offset = 0;
    for (const f of files) {
      let name = clean(f.name);
      for (let i = 2; used.has(name.toLowerCase()); i++) name = clean(f.name).replace(/(\.[^./]+)?$/, `-${i}$1`);
      used.add(name.toLowerCase());
      const n = enc.encode(name), data = enc.encode(f.text ?? ""), crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, n.length, 2], [28, 0, 2]]
        .forEach(([at, v, len]) => (len === 4 ? local.setUint32(at, v, true) : local.setUint16(at, v, true)));
      const cd = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, n.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]
        .forEach(([at, v, len]) => (len === 4 ? cd.setUint32(at, v, true) : cd.setUint16(at, v, true)));
      parts.push(local, n, data); central.push(cd, n);
      offset += 30 + n.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]]
      .forEach(([at, v, len]) => (len === 4 ? end.setUint32(at, v, true) : end.setUint16(at, v, true)));
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }
  root.makeZip = makeZip;
  if (typeof module !== "undefined") module.exports = { makeZip, crc32 };
})(typeof globalThis !== "undefined" ? globalThis : this);
