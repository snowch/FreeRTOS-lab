'use strict';

// Import only a learner-selected local source file. The returned text is
// exactly what a textarea can retain: one UTF-8 BOM removed and CRLF/CR
// normalized to LF. No source is executed, fetched or persisted here.
(() => {
  const MAX_BYTES = 65536;
  async function read(file) {
    if (!file || typeof file.name !== 'string' || file.name.length > 512 || !/\.c$/i.test(file.name))
      throw new Error('Choose one C source file ending in .c.');
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_BYTES)
      throw new Error('Choose a source file from 1 to 65,536 bytes, including any BOM.');
    let buffer;
    try { buffer = await file.arrayBuffer(); }
    catch { throw new Error('Could not read the selected C file. Choose it again.'); }
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== file.size)
      throw new Error('The selected file size changed or could not be read completely.');
    let decoded;
    try { decoded = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(buffer); }
    catch { throw new Error('The selected file is not valid UTF-8 text.'); }
    const bom = decoded.startsWith('\uFEFF');
    if (bom) decoded = decoded.slice(1);
    const newlineChanged = /\r/.test(decoded);
    const source = decoded.replace(/\r\n?/g, '\n');
    // Reject NUL and non-text control bytes even when a binary file has a
    // misleading .c name. Ordinary C syntax is left to the real compiler.
    if (/[\u0000-\u0008\u000E-\u001F\u007F]/.test(source))
      throw new Error('The selected file contains non-text control characters.');
    if (!source.trim()) throw new Error('The selected C file contains no source text.');
    return {source,name:file.name,bytes:file.size,bom,newlineChanged};
  }
  globalThis.CourseSourceImport = Object.freeze({read,MAX_BYTES});
})();
