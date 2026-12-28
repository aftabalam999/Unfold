// Runs Unfold without its own server: the browser analyses the code and saves projects in IndexedDB.
// It answers the same requests as server.js, so the pages work the same way in both versions.
import { analyze } from './engine/analyze.js';
import { parseGitHubUrl, UserError } from './github.js';
import { fromUpload } from './intake.js';
import { readTarGz } from './tar.js';

let opened;
const database = () => (opened ??= new Promise((ok, no) => {
  const request = indexedDB.open('unfold', 1);
  request.onupgradeneeded = () => { request.result.createObjectStore('projects'); request.result.createObjectStore('list'); };
  request.onsuccess = () => ok(request.result);
  request.onerror = () => { opened = undefined; no(new Error('This browser is blocking storage, so projects cannot be saved. Private windows often do this.')); };
}));
async function run(mode, work) {
  const tx = (await database()).transaction(['projects', 'list'], mode);
  return new Promise((ok, no) => {
    const request = work(tx.objectStore('projects'), tx.objectStore('list'));
    tx.oncomplete = () => ok(request?.result);
    tx.onabort = tx.onerror = () => no(new Error(tx.error?.name === 'QuotaExceededError' ? 'This browser has no room left. Remove a project and try again.' : 'The project could not be saved in this browser.'));
  });
}

let last = null; // the open project, so each file does not load it again
async function load(id) {
  if (last?.id !== id) { const project = await run('readonly', (projects) => projects.get(id)); if (!project) return null; last = { id, project }; }
  return last.project;
}
async function save(input) {
  const analysis = analyze(input);
  analysis.skipped = input.skipped;
  const id = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const project = { analysis, texts: Object.fromEntries(input.files.filter((f) => f.text !== null).map((f) => [f.path, f.text])) };
  const summary = { id, name: analysis.name, kind: analysis.kind, files: analysis.counts.files, analyzedAt: analysis.analyzedAt };
  await run('readwrite', (projects, list) => { projects.put(project, id); list.put(summary, id); });
  last = { id, project };
  return id;
}
async function download(link) {
  const { owner, repo, branch } = parseGitHubUrl(link);
  let res;
  try { res = await fetch('/api/repo?' + new URLSearchParams({ url: `${owner}/${repo}${branch ? `/tree/${branch}` : ''}` })); }
  catch { throw new UserError('Could not connect. Check your internet connection and try again.'); }
  if (!res.ok) throw new UserError((await res.json().catch(() => null))?.error ?? 'The repository could not be downloaded. Try again.');
  const { files, skipped } = await readTarGz(res.body);
  return { ...fromUpload({ name: repo, files, skipped }), source: { type: 'github', url: `https://github.com/${owner}/${repo}`, branch } };
}

const json = (body, status = 200) => Response.json(body, { status });
export async function handle(path, { method = 'GET', body } = {}) {
  try {
    const url = new URL(path, 'http://x/');
    const [, area, id, action] = url.pathname.split('/');
    if (area === 'status') return json({ ai: false });
    if (method === 'POST' && id === 'github') return json({ id: await save(await download(JSON.parse(body).url)) }, 201);
    if (method === 'POST' && id === 'upload') return json({ id: await save(fromUpload(JSON.parse(body))) }, 201);
    if (!id) return json((await run('readonly', (_, list) => list.getAll())).sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt)));
    if (method === 'DELETE') { await run('readwrite', (projects, list) => { projects.delete(id); list.delete(id); }); last = null; return json({}); }
    const project = await load(id);
    if (!project) return json({ error: 'This project is not saved in this browser. Add it again from the home page.' }, 404);
    if (action !== 'file') return json(project.analysis);
    const file = url.searchParams.get('path');
    return Object.hasOwn(project.texts, file) ? json({ text: project.texts[file] }) : json({ error: 'There is no text to show for this file.' }, 404);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    return json({ error: error.message || 'Something went wrong. Try again.' }, 400);
  }
}
