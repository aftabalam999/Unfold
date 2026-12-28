// Gets the files of a project: from a public GitHub link, or from a folder sent by the browser.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileStatus, isIgnoredDir, isIgnoredPath, MAX_FILES, MAX_TOTAL_BYTES } from '../public/rules.js';

export class UserError extends Error {}

export function parseGitHubUrl(input) {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/tree\/([^/?#]+))?(?:[/?#].*)?$/.exec(String(input ?? '').trim());
  if (!m || /^\.+$/.test(m[2])) throw new UserError('That does not look like a GitHub link. It should look like https://github.com/owner/project.');
  const branch = m[3] ? decodeURIComponent(m[3]) : null;
  if (branch && !/^[\w][\w.\-+]*$/.test(branch)) throw new UserError('That branch name is not supported. Try the link to the main page of the repository.');
  return { owner: m[1], repo: m[2], branch };
}

function git(args, env) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { env, timeout: 180_000, maxBuffer: 4_000_000 }, (error, _out, stderr) => {
      if (!error) return resolve();
      if (error.code === 'ENOENT') return reject(new UserError('Git is not installed on this computer. Install it, or choose a folder instead.'));
      if (error.killed) return reject(new UserError('Downloading took more than 3 minutes. Clone the repository yourself and choose its folder instead.'));
      if (/Remote branch .* not found/i.test(stderr)) return reject(new UserError('That branch does not exist in this repository.'));
      if (/not found|could not read Username|Authentication failed|terminal prompts disabled/i.test(stderr)) return reject(new UserError('GitHub could not find a public repository at that link. If it is private, choose its folder from your computer instead.'));
      if (/Could not resolve host|unable to access/i.test(stderr)) return reject(new UserError('Could not reach GitHub. Check your internet connection and try again.'));
      reject(new Error(`git failed: ${stderr.slice(0, 500)}`));
    });
  });
}

export async function fromGitHub(link) {
  const { owner, repo, branch } = parseGitHubUrl(link);
  const url = `https://github.com/${owner}/${repo}`;
  const dir = await mkdtemp(join(tmpdir(), 'unfold-'));
  try {
    // The clone ignores your personal Git setup, so it can only open public repositories
    // and nothing in the repository is ever run.
    const env = { PATH: process.env.PATH, HOME: dir, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' };
    await git(['-c', 'credential.helper=', '-c', 'core.symlinks=false', '-c', 'core.hooksPath=/dev/null', 'clone', '--quiet', '--depth', '1', '--single-branch', '--no-tags',
      ...(branch ? ['--branch', branch] : []), '--', url + '.git', join(dir, 'repo')], env);
    const files = await readFolder(join(dir, 'repo'));
    return { name: repo, source: { type: 'github', url, branch }, ...files };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function readFolder(root) {
  const files = [];
  let total = 0;
  let skipped = 0;
  const walk = async (dir) => {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) { if (!isIgnoredDir(item.name)) await walk(full); continue; }
      if (!item.isFile()) continue;
      if (files.length >= MAX_FILES) { skipped++; continue; }
      const { size } = await lstat(full);
      const path = relative(root, full).split(sep).join('/');
      let status = fileStatus(path, size);
      let text = null;
      if (status === 'read' && total + size > MAX_TOTAL_BYTES) status = 'large';
      if (status === 'read') {
        text = await readFile(full, 'utf8');
        total += size;
        if (text.includes('\0')) { text = null; status = 'binary'; }
      }
      files.push({ path, size, status, text });
    }
  };
  await walk(root);
  return { files, skipped };
}

/** Checks a folder sent by the browser and applies the same rules again. */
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
