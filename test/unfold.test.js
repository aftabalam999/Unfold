import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../public/engine/analyze.js';
import { parseGitHubUrl } from '../public/github.js';
import { fromUpload } from '../public/intake.js';
import { fileStatus, isIgnoredPath } from '../public/rules.js';
import { buildRequest } from '../lib/ai.js';

const project = (texts) => analyze({ name: 'demo', source: { type: 'folder' }, files: Object.entries(texts).map(([path, text]) => ({ path, text, size: text.length, status: 'read' })) });
const uses = (a, path) => a.files.find((f) => f.path === path).uses.sort();

test('understands GitHub links and rejects anything else', () => {
  assert.deepEqual(parseGitHubUrl('https://github.com/expressjs/express'), { owner: 'expressjs', repo: 'express', branch: null });
  assert.equal(parseGitHubUrl('github.com/a/b.git').repo, 'b');
  assert.equal(parseGitHubUrl('https://github.com/a/next.js/tree/dev/src').branch, 'dev');
  assert.equal(parseGitHubUrl('a/b').owner, 'a');
  for (const bad of ['', 'https://evil.com/a/b', '--upload-pack=x/y', 'a/..', 'https://github.com/a', 'file:///etc/passwd']) assert.throws(() => parseGitHubUrl(bad), bad);
  assert.throws(() => parseGitHubUrl('https://github.com/a/b/tree/--upload-pack=x'));
});

test('never reads secrets or downloaded libraries', () => {
  for (const p of ['.env', 'app/.env.local', 'keys/server.pem', 'credentials.json']) assert.equal(fileStatus(p, 10), 'secret', p);
  assert.equal(fileStatus('.env.example', 10), 'read');
  assert.ok(isIgnoredPath('a/node_modules/x/index.js'));
  const up = fromUpload({ name: 'x', files: [{ path: '.env', size: 9, text: 'KEY=hunter2' }, { path: '../up.js', size: 1, text: 'x' }, { path: 'a.js', size: 1, text: 'x' }] });
  assert.deepEqual(up.files.map((f) => [f.path, f.text]), [['.env', null], ['a.js', 'x']]);
});

test('follows a TypeScript web app: aliases, routes, data and order', () => {
  const a = project({
    'package.json': JSON.stringify({ name: 'shop', scripts: { dev: 'next dev' }, dependencies: { next: '1', react: '1', '@prisma/client': '1' } }),
    'tsconfig.json': '{ // paths\n "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, }',
    'src/app/layout.tsx': "import Nav from '@/components/Nav'\nexport default function Layout() {}",
    'src/app/(shop)/cart/page.tsx': "import { db } from '@/lib/db'\nexport default function Cart() {}",
    'src/app/api/orders/route.ts': "import { db } from '../../../lib/db.js'\nexport async function GET() {}\nexport async function POST() {}",
    'src/components/Nav.tsx': 'export default function Nav() { return null }',
    'src/lib/db.ts': 'export const db = process.env.DATABASE_URL',
    'prisma/schema.prisma': 'model Order {\n  id Int @id\n  total Int\n}\n',
  });
  assert.deepEqual(uses(a, 'src/app/layout.tsx'), ['src/components/Nav.tsx']);
  assert.deepEqual(uses(a, 'src/app/api/orders/route.ts'), ['src/lib/db.ts']);
  assert.equal(a.entries[0].path, 'src/app/layout.tsx');
  assert.deepEqual(a.routes.map((r) => `${r.method} ${r.path}`).sort(), ['GET /api/orders', 'PAGE /cart', 'POST /api/orders']);
  assert.deepEqual(a.models[0].fields, ['id', 'total']);
  assert.deepEqual(a.settings.map((s) => s.name), ['DATABASE_URL']);
  assert.match(a.summary, /Next\.js.*TypeScript/);
});

test('follows Python packages and FastAPI routes', () => {
  const a = project({
    'requirements.txt': 'fastapi==1\nuvicorn\n',
    'app/main.py': 'from fastapi import FastAPI\nfrom .routers import users\nfrom app.db import get\napp = FastAPI()\n',
    'app/routers/__init__.py': '', 'app/routers/users.py': '@router.get("/users/{id}")\nasync def one(id): ...\n',
    'app/db.py': '"""Opens the database connection."""\ndef get(): ...\n',
  });
  assert.deepEqual(uses(a, 'app/main.py'), ['app/db.py', 'app/routers/users.py']);
  assert.equal(a.routes[0].path, '/users/{id}');
  assert.equal(a.files.find((f) => f.path === 'app/db.py').about, 'Opens the database connection.');
  assert.ok(a.run.steps.some((s) => s.command === 'uvicorn app.main:app --reload'));
});

test('follows Go, Java and Rust', () => {
  const a = project({
    'go.mod': 'module example.com/x\n', 'main.go': 'package main\nimport (\n\t"example.com/x/store"\n)\nfunc main() { store.Open(); help() }', 'help.go': 'package main\nfunc help() {}', 'store/open.go': 'package store\nfunc Open() {}', 'store/other.go': 'package store\nfunc Other() {}',
    'j/com/a/App.java': 'import com.a.b.Service;\npublic class App {}', 'j/com/a/b/Service.java': 'public class Service {}',
    'src/main.rs': 'mod config;\nuse crate::net::Client;\nfn main() {}', 'src/config.rs': 'pub fn load() {}', 'src/net/mod.rs': 'pub struct Client;',
  });
  assert.deepEqual(uses(a, 'main.go'), ['help.go', 'store/open.go']);
  assert.deepEqual(uses(a, 'j/com/a/App.java'), ['j/com/a/b/Service.java']);
  assert.deepEqual(uses(a, 'src/main.rs'), ['src/config.rs', 'src/net/mod.rs']);
});

test('copes with circular links, broken files and empty projects', () => {
  const a = project({ 'a.js': "import './b'", 'b.js': "import './a'", 'package.json': '{ broken', 'constructor/toString.js': 'x' });
  assert.deepEqual(uses(a, 'a.js'), ['b.js']);
  assert.equal(project({ 'notes.md': 'hi' }).entries.length, 0);
});

test('AI requests include the code but never private files', () => {
  const texts = { 'index.js': 'start()' };
  const analysis = analyze({ name: 'd', source: {}, files: [{ path: 'index.js', text: 'start()', size: 7, status: 'read' }, { path: '.env', text: null, size: 5, status: 'secret' }] });
  const r = buildRequest({ analysis, texts }, { question: 'What is this?', history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] });
  assert.match(r.system[1].text, /<file path="index\.js">\nstart\(\)/);
  assert.doesNotMatch(r.system[1].text, /<file path="\.env">/);
  assert.deepEqual(r.messages.map((m) => m.role), ['user', 'assistant', 'user']);
});

test('ignores routes in comments, and treats framework-opened files as starting points', () => {
  const a = project({
    'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>',
    'src/main/java/org/x/samples/App.java': '@SpringBootApplication\npublic class App {}',
    'src/main/java/org/x/samples/PetController.java': '/**\n * @GetMapping("/fake")\n */\n@RestController\npublic class PetController {\n  @GetMapping("/pets")\n  Pet all() {}\n}',
    'src/main/java/org/x/samples/Pet.java': '@Entity\npublic class Pet {}',
  });
  assert.equal(a.entries[0].path, 'src/main/java/org/x/samples/App.java');
  assert.deepEqual(a.routes.map((r) => `${r.path}:${r.line}`), ['/pets:6']);
  assert.deepEqual(a.openedByUrl, ['src/main/java/org/x/samples/PetController.java']);
  assert.equal(a.counts.reached, 3);
  assert.ok(a.run.steps.some((s) => s.command === 'mvn spring-boot:run'));
});

test('counts each stored record once', () => {
  const a = project({ 'models.py': 'class Item(ItemBase, table=True):\n    id: int = Field()\nclass ItemBase(SQLModel):\n    x: int\n', 'migrations/1.sql': 'CREATE TABLE item (\n  id int\n);' });
  assert.deepEqual(a.models.map((m) => m.name), ['Item']);
  assert.deepEqual(project({ '1.sql': 'CREATE TABLE a (\n  id int\n);', '2.sql': 'CREATE TABLE a (\n  id int\n);' }).models.map((m) => m.fields), [['id']]);
});

test('the mind map opens step by step and never loops forever', async () => {
  const { buildSteps } = await import('../public/mindtree.js');
  const a = project({ 'package.json': '{"scripts":{"start":"node index.js"},"dependencies":{"express":"1"}}', 'index.js': "require('./lib/a')\napp.get('/x', f)\napp.listen(1)", 'lib/a.js': "require('./b')", 'lib/b.js': "require('./a'); require('../index')" });
  const steps = buildSteps(a);
  assert.ok(steps.length >= 6 && steps.length <= 10);
  assert.equal(steps[0].title, 'What is this project?');
  let total = 0;
  const walk = (items, depth) => { for (const x of items) { assert.ok(x.title && depth < 12 && ++total < 2000); if (x.kids) { const k = x.kids(); assert.ok(k.length, x.title); walk(k, depth + 1); } } };
  walk(steps, 0);
  const start = steps.find((x) => x.title === 'Where does it start?').kids()[0];
  assert.deepEqual(start.kids()[0].kids().map((x) => x.full), ['lib/b.js']);
  assert.equal(start.kids()[0].kids()[0].kids, null);
  assert.ok(buildSteps(project({ 'notes.md': 'hi' })).length >= 2);
});

test('unpacks a repository archive in the browser format, long names included', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { readTarGz } = await import('../public/tar.js');
  const dir = mkdtempSync(join(tmpdir(), 'unfold-test-'));
  try {
    const deep = `src/${'a-long-folder-name/'.repeat(9)}ünï.js`;
    const want = { 'a.js': 'x'.repeat(1300), 'empty.py': '', '.env': 'S=1', [deep]: 'ok()', 'node_modules/z/i.js': 'no', 'pic.png': 'zz' };
    for (const [p, t] of Object.entries(want)) { mkdirSync(join(dir, 'r', p, '..'), { recursive: true }); writeFileSync(join(dir, 'r', p), t); }
    const git = (...a) => execFileSync('git', ['-C', join(dir, 'r'), '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]);
    git('init', '-q'); git('add', '-Af'); git('commit', '-qm', 'x'); git('archive', '--format=tar.gz', '--prefix=repo-1/', '-o', join(dir, 'a.tgz'), 'HEAD');
    const { files } = await readTarGz(new Blob([readFileSync(join(dir, 'a.tgz'))]).stream());
    assert.deepEqual(Object.fromEntries(files.map((f) => [f.path, f.text])), { 'a.js': want['a.js'], 'empty.py': '', '.env': null, [deep]: 'ok()', 'pic.png': null });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the download function refuses other websites and bad links', async () => {
  const { GET } = await import('../api/repo.js');
  const ask = (url, site) => GET(new Request(`https://x.test/api/repo?url=${encodeURIComponent(url)}`, { headers: site ? { 'sec-fetch-site': site } : {} }));
  assert.equal((await ask('a/b', 'cross-site')).status, 403);
  assert.equal((await ask('a/b')).status, 403);
  assert.equal((await ask('https://evil.com/a/b', 'same-origin')).status, 400);
});
