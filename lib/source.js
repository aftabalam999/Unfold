// Downloads a public GitHub repository with Git (local version only).
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileStatus, isIgnoredDir, MAX_FILES, MAX_TOTAL_BYTES } from '../public/rules.js';
import { parseGitHubUrl, UserError } from '../public/github.js';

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
