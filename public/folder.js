// Reads a folder in the browser. Skipped folders and private files are never opened.
import { fileStatus, isIgnoredDir, isIgnoredPath, MAX_FILES, MAX_TOTAL_BYTES } from './rules.js';

async function walk(entry, prefix, out) {
  if (entry.isFile) { out.push({ path: prefix + entry.name, file: await new Promise((ok, no) => entry.file(ok, no)) }); return; }
  if (out.length > MAX_FILES || (prefix && isIgnoredDir(entry.name))) return;
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((ok, no) => reader.readEntries(ok, no)); // returns at most 100 at a time
    if (!batch.length) break;
    for (const child of batch) await walk(child, `${prefix}${entry.name}/`, out);
  }
}

export async function filesFromDrop(items) {
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length !== 1 || !entries[0].isDirectory) throw new Error('Drop one project folder here.');
  const out = [];
  await walk(entries[0], '', out);
  return out;
}
export const filesFromPicker = (input) => [...input.files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));

export async function prepare(items, onProgress) {
  const name = items[0]?.path.split('/')[0] ?? '';
  const wanted = items.map((i) => ({ ...i, path: i.path.split('/').slice(1).join('/') })).filter((i) => i.path && !isIgnoredPath(i.path));
  const files = [];
  let total = 0;
  for (const { path, file } of wanted.slice(0, MAX_FILES)) {
    let text = null;
    if (fileStatus(path, file.size) === 'read' && total + file.size <= MAX_TOTAL_BYTES) { text = await file.text(); total += file.size; }
    files.push({ path, size: file.size, text });
    if (files.length % 50 === 0) onProgress(files.length, wanted.length);
  }
  if (!files.length) throw new Error('That folder has no files Unfold can read.');
  return { name, files, skipped: Math.max(0, wanted.length - MAX_FILES) };
}
