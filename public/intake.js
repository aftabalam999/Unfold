// Checks a list of files before it is analysed, and applies the reading rules again.
import { fileStatus, isIgnoredPath, MAX_FILES, MAX_TOTAL_BYTES } from './rules.js';
import { UserError } from './github.js';

export function fromUpload(body) {
  if (!body || !Array.isArray(body.files)) throw new UserError('No files were received.');
  const files = [];
  const seen = new Set();
  let total = 0;
  for (const f of body.files) {
    if (files.length >= MAX_FILES) break;
    if (typeof f?.path !== 'string' || f.path.length > 1000) continue;
    const path = f.path.replace(/^\/+/, '');
    if (!path || path.split('/').some((x) => x === '..' || x === '') || isIgnoredPath(path) || seen.has(path)) continue;
    seen.add(path);
    const size = Number.isFinite(f.size) ? f.size : 0;
    let status = fileStatus(path, size);
    let text = status === 'read' && typeof f.text === 'string' ? f.text : null;
    if (status === 'read' && (text === null || total + text.length > MAX_TOTAL_BYTES)) { status = 'large'; text = null; }
    if (text?.includes('\0')) { text = null; status = 'binary'; }
    total += text?.length ?? 0;
    files.push({ path, size, status, text });
  }
  if (!files.length) throw new UserError('That folder has no files Unfold can read.');
  const name = String(body.name ?? '').replace(/[/\\]/g, '').trim().slice(0, 100) || 'My project';
  return { name, source: { type: 'folder' }, files, skipped: Number(body.skipped) || 0 };
}
