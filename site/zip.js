'use strict';

// Minimal ZIP "store" writer (no compression or external dependency).
// Text is UTF-8, with local and central headers, CRC32 and a final directory.
(() => {
  const encoder = new TextEncoder();
  const crcTable = Uint32Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function header(size) {
    const bytes = new Uint8Array(size);
    const v = new DataView(bytes.buffer);
    return {bytes, u16: (at, x) => v.setUint16(at, x, true), u32: (at, x) => v.setUint32(at, x, true)};
  }
  function store(files) {
    const parts = [];
    const directory = [];
    let offset = 0;
    if (files.length > 65535) throw new Error('Too many ZIP files.');
    const seen = new Set();
    for (const [path, content] of files) {
      if (!path || path.startsWith('/') || path.split('/').some(part => !part || part === '..') ||
          path.includes('\\') || seen.has(path)) throw new Error('Invalid ZIP entry: ' + path);
      seen.add(path);
      const name = encoder.encode(path);
      const bytes = typeof content === 'string' ? encoder.encode(content) : content;
      if (name.length > 65535 || !(bytes instanceof Uint8Array)) throw new Error('Invalid ZIP data.');
      const crc = crc32(bytes);
      const local = header(30);
      local.u32(0, 0x04034b50);
      local.u16(4, 20); local.u16(6, 0x800); // UTF-8
      local.u16(12, 33); // deterministic DOS date: 1980-01-01
      local.u32(14, crc); local.u32(18, bytes.length); local.u32(22, bytes.length);
      local.u16(26, name.length);
      parts.push(local.bytes, name, bytes);
      const central = header(46);
      central.u32(0, 0x02014b50);
      central.u16(4, 20); central.u16(6, 20); central.u16(8, 0x800);
      central.u16(14, 33);
      central.u32(16, crc); central.u32(20, bytes.length); central.u32(24, bytes.length);
      central.u16(28, name.length); central.u32(42, offset);
      directory.push(central.bytes, name);
      offset += local.bytes.length + name.length + bytes.length;
      if (offset > 0xffffffff) throw new Error('ZIP exceeds supported size.');
    }
    const directorySize = directory.reduce((sum, bytes) => sum + bytes.length, 0);
    const end = header(22);
    end.u32(0, 0x06054b50);
    end.u16(8, files.length); end.u16(10, files.length);
    end.u32(12, directorySize); end.u32(16, offset);
    parts.push(...directory, end.bytes);
    const result = new Uint8Array(offset + directorySize + end.bytes.length);
    let length = 0;
    for (const bytes of parts) { result.set(bytes, length); length += bytes.length; }
    return result;
  }
  globalThis.CourseZip = Object.freeze({store});
})();
