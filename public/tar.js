// Unpacks a .tar.gz file while it downloads, reading only the files worth keeping.
import { fileStatus, isIgnoredPath, MAX_FILES, MAX_TOTAL_BYTES } from './rules.js';
import { UserError } from './github.js';

const MAX_UNPACKED = 600_000_000;

function reader(stream) {
  const source = stream.getReader();
  let chunk = new Uint8Array(0), total = 0;
  const pull = async () => {
    const { value, done } = await source.read();
    if (done) return false;
    total += value.length;
    if (total > MAX_UNPACKED) { await source.cancel(); throw new UserError('This repository is too large to open here. Download it and choose a folder inside it instead.'); }
    chunk = value;
    return true;
  };
  return {
    /** Reads exactly n bytes; returns null at the end of the file. With keep = false the bytes are skipped. */
    async take(n, keep = true) {
      const out = keep ? new Uint8Array(n) : null;
      let got = 0;
      while (got < n) {
        if (!chunk.length && !(await pull())) { if (got === 0) return null; throw new UserError('The download stopped early. Try again.'); }
        const part = chunk.subarray(0, n - got);
        out?.set(part, got);
        got += part.length;
        chunk = chunk.subarray(part.length);
      }
      return out ?? true;
    },
  };
}

export async function readTarGz(body, onProgress = () => {}) {
  const tar = reader(body.pipeThrough(new DecompressionStream('gzip')));
  const decode = new TextDecoder();
  const text = (bytes) => { const end = bytes.indexOf(0); return decode.decode(end < 0 ? bytes : bytes.subarray(0, end)); };
  const files = [];
  let longName = null, kept = 0, skipped = 0;
  for (;;) {
    const head = await tar.take(512);
    if (!head || head.every((b) => b === 0)) break;
    const size = parseInt(text(head.subarray(124, 136)).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new UserError('The download could not be read. Try again.');
    const type = String.fromCharCode(head[156]);
    const padding = (512 - (size % 512)) % 512;
    if (type === 'x' || type === 'L') { // a long file name for the next entry
      if (size > 1_000_000) throw new UserError('The download could not be read. Try again.');
      const data = await tar.take(size);
      if (type === 'L') longName = text(data);
      else for (let at = 0; at < data.length;) {
        const space = data.indexOf(32, at);
        const length = parseInt(decode.decode(data.subarray(at, space)), 10);
        if (!(length > 0)) break;
        const record = decode.decode(data.subarray(space + 1, at + length - 1));
        if (record.startsWith('path=')) longName = record.slice(5);
        at += length;
      }
      await tar.take(padding, false);
      continue;
    }
    const prefix = text(head.subarray(345, 500));
    const full = longName ?? (prefix ? prefix + '/' : '') + text(head.subarray(0, 100));
    if (type !== 'g') longName = null;
    const path = full.split('/').slice(1).join('/'); // GitHub puts everything in one outer folder
    const isFile = (type === '0' || type === '\0') && path && !isIgnoredPath(path);
    if (isFile && files.length >= MAX_FILES) skipped++;
    if (!isFile || files.length >= MAX_FILES) { await tar.take(size + padding, false); continue; }
    const read = fileStatus(path, size) === 'read' && kept + size <= MAX_TOTAL_BYTES;
    const data = await tar.take(size, read);
    await tar.take(padding, false);
    if (read) kept += size;
    files.push({ path, size, text: read ? (size ? decode.decode(data) : '') : null });
    if (files.length % 200 === 0) onProgress(files.length);
  }
  return { files, skipped };
}
