// The local web server. It serves the pages in /public and the small API they use.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extname, join } from 'node:path';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));

const { analyze } = await import('./public/engine/analyze.js');
const { fromGitHub } = await import('./lib/source.js');
const { fromUpload } = await import('./public/intake.js');
const { UserError } = await import('./public/github.js');
const { aiReady, buildRequest, streamAnswer, explainError, MODEL } = await import('./lib/ai.js');
const { createStore } = await import('./lib/store.js');

const PORT = Number(process.env.PORT) || 4870;
const store = createStore(process.env.UNFOLD_DATA || join(ROOT, 'data'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const PAGES = new Set(['/index.html', '/app.js', '/views.js', '/dom.js', '/map.js', '/icons.js', '/mindmap.js', '/mindtree.js', '/folder.js', '/rules.js', '/github.js', '/intake.js', '/hosted.js', '/tar.js', ...['analyze', 'imports', 'symbols', 'catalog', 'path'].map((x) => `/engine/${x}.js`), '/style.css', '/icon.svg', '/fonts/manrope.woff2']);
const SAFETY = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};

const json = (res, status, body) => { res.writeHead(status, { ...SAFETY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

async function readBody(req, limit) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new UserError('Expected JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new UserError('That project is too large to send. Choose a smaller folder inside it.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new UserError('The request could not be read.'); }
}

async function saveProject(input) {
  const analysis = analyze(input);
  analysis.skipped = input.skipped;
  const texts = Object.fromEntries(input.files.filter((f) => f.text !== null).map((f) => [f.path, f.text]));
  return store.save({ analysis, texts });
}

async function answer(req, res, project, options) {
  if (!aiReady()) return json(res, 409, { error: 'Add an API key to turn on AI explanations.' });
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  let started = false;
  try {
    for await (const text of streamAnswer(buildRequest(project, options), stop.signal)) {
      if (!started) { res.writeHead(200, { ...SAFETY, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); started = true; }
      res.write(text);
    }
    if (!started) return json(res, 502, { error: 'The AI returned an empty answer. Try again.' });
    res.end();
  } catch (error) {
    if (stop.signal.aborted) return;
    console.error('AI request failed:', error.message);
    if (started) res.end(`\n\n${explainError(error)}`); else json(res, 502, { error: explainError(error) });
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);

  if (parts[0] !== 'api') {
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (req.method !== 'GET' || !PAGES.has(path)) return json(res, 404, { error: 'Not found.' });
    const body = await readFile(join(ROOT, 'public', path));
    res.writeHead(200, { ...SAFETY, 'Content-Type': TYPES[extname(path)], 'Cache-Control': 'no-cache' });
    return res.end(body);
  }

  const route = `${req.method} ${parts.slice(1, 2).join('/')}`;
  if (route === 'GET status') return json(res, 200, { ai: aiReady(), model: MODEL });
  if (parts[1] !== 'projects') return json(res, 404, { error: 'Not found.' });
  const [, , id, action] = parts;

  if (req.method === 'GET' && !id) return json(res, 200, await store.list());
  if (req.method === 'POST' && id === 'github') return json(res, 201, { id: await saveProject(await fromGitHub((await readBody(req, 10_000)).url)) });
  if (req.method === 'POST' && id === 'upload') return json(res, 201, { id: await saveProject(fromUpload(await readBody(req, 90_000_000))) });

  const project = await store.get(id ?? '');
  if (!project) return json(res, 404, { error: 'This project is no longer saved. Add it again.' });
  if (req.method === 'GET' && !action) return json(res, 200, project.analysis);
  if (req.method === 'DELETE' && !action) { await store.remove(id); return json(res, 200, {}); }
  if (req.method === 'GET' && action === 'file') {
    const path = url.searchParams.get('path') ?? '';
    return Object.hasOwn(project.texts, path) ? json(res, 200, { text: project.texts[path] }) : json(res, 404, { error: 'There is no text to show for this file.' });
  }
  if (req.method === 'POST' && action === 'explain') {
    const { task, path } = await readBody(req, 10_000);
    if (!['overview', 'flow', 'folders', 'file'].includes(task) || (task === 'file' && !Object.hasOwn(project.texts, path))) throw new UserError('There is nothing to explain there.');
    return answer(req, res, project, { task, path });
  }
  if (req.method === 'POST' && action === 'ask') {
    const { question, history } = await readBody(req, 1_000_000);
    if (typeof question !== 'string' || !question.trim() || question.length > 4000) throw new UserError('Write a question of up to 4,000 characters.');
    const past = (Array.isArray(history) ? history : []).filter((m) => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string' && m.content).slice(-12).map(({ role, content }) => ({ role, content }));
    while (past.length && past[0].role !== 'user') past.shift();
    return answer(req, res, project, { question: question.trim(), history: past });
  }
  json(res, 404, { error: 'Not found.' });
}

export const server = createServer(async (req, res) => {
  try {
    // Only pages served from this computer may use the API. This stops other websites
    // open in the same browser from reading your code or spending your AI credit.
    const port = server.address()?.port;
    const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    if (!hosts.includes(req.headers.host)) return json(res, 403, { error: 'Open Unfold at http://localhost.' });
    if (req.headers.origin && !hosts.some((h) => req.headers.origin === `http://${h}`)) return json(res, 403, { error: 'Requests from other websites are not allowed.' });
    await handle(req, res);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    if (res.headersSent) res.end(); else json(res, error instanceof UserError ? 400 : 500, { error: error instanceof UserError ? error.message : 'Something went wrong. The terminal running Unfold has the details.' });
  }
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Start with another one: PORT=4871 npm start` : error);
  process.exit(1);
});
server.listen(process.env.PORT === '0' ? 0 : PORT, '127.0.0.1', () => {
  console.log(`Unfold is ready: http://localhost:${server.address().port}`);
  console.log(aiReady() ? `AI explanations are on (${MODEL}).` : 'AI explanations are off. Add ANTHROPIC_API_KEY to .env to turn them on.');
});
