// Saves analysed projects in the data folder, so they are still there after a restart.
import { mkdir, readFile, readdir, writeFile, rm, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const VALID_ID = /^[a-f0-9]{16}$/;

export function createStore(dir) {
  const cache = new Map();
  const fileOf = (id) => join(dir, `${id}.json`);
  const remember = (id, project) => { cache.delete(id); cache.set(id, project); if (cache.size > 5) cache.delete(cache.keys().next().value); };
  return {
    async save(project) {
      const id = randomBytes(8).toString('hex');
      await mkdir(dir, { recursive: true });
      await writeFile(fileOf(id) + '.tmp', JSON.stringify(project), { mode: 0o600 });
      await rename(fileOf(id) + '.tmp', fileOf(id));
      remember(id, project);
      return id;
    },
    async get(id) {
      if (!VALID_ID.test(id)) return null;
      if (cache.has(id)) return cache.get(id);
      try { const project = JSON.parse(await readFile(fileOf(id), 'utf8')); remember(id, project); return project; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async list() {
      let names = [];
      try { names = await readdir(dir); } catch { return []; }
      const items = await Promise.all(names.filter((n) => VALID_ID.test(n.replace(/\.json$/, '')) && n.endsWith('.json')).map(async (n) => {
        try { const { analysis: a } = JSON.parse(await readFile(join(dir, n), 'utf8')); return { id: n.slice(0, -5), name: a.name, kind: a.kind, files: a.counts.files, source: a.source, analyzedAt: a.analyzedAt }; } catch { return null; }
      }));
      return items.filter(Boolean).sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt));
    },
    async remove(id) { if (VALID_ID.test(id)) { cache.delete(id); await rm(fileOf(id), { force: true }); } },
  };
}
