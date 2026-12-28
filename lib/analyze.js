// Turns a list of files into an explanation of the whole project. No AI is used here.
import { posix as p } from 'node:path';
import { LANGUAGES, CODE_LANGS, CATEGORY_ORDER, lookupLibrary, folderMeaning, fileMeaning } from './catalog.js';
import { findSymbols } from './symbols.js';
import { linkFiles, parseJsonc } from './imports.js';

const all = (re, text) => [...text.matchAll(re)];
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const list = (items, max = 3) => {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0] ?? '';
};
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|fixtures|__mocks__|testdata)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$|(^|\/)conftest\.py$|Tests?\.(java|kt|cs|swift)$/;
const SIDE_FOLDER = /^(docs?|docs_src|examples?|demos?|samples?|benchmarks?|scripts|storybook|\.storybook|\.github|website)$/;
/** Examples, docs and scripts beside the real code. Only folders near the top count: deeper ones are part of the app. */
const SIDE = { test(path) { const parts = path.split('/').slice(0, -1); const src = parts.indexOf('src'); return parts.slice(0, src < 0 ? 3 : Math.min(src, 3)).some((x) => SIDE_FOLDER.test(x)); } };
/** Hides comments without moving any text, so examples written in comments are not mistaken for real code. */
const blank = (x) => x.replace(/[^\n]/g, ' ');
function withoutComments(text, language) {
  if (language === 'Python') return text.replace(/^[ \t]*[rRuUbB]?("""|''')[\s\S]*?\1/gm, blank).replace(/^[ \t]*#.*$/gm, blank);
  if (language === 'Ruby') return text.replace(/^[ \t]*#.*$/gm, blank);
  return text.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}
const CONFIG = /(^|\/)[^/]*(\.config\.\w+|rc\.\w+|\.setup\.\w+|\.d\.ts)$|(^|\/)(setup\.py|gulpfile\.js|Gruntfile\.js)$/;
const languageOf = (path) => LANGUAGES[p.extname(path).slice(1).toLowerCase()] ?? null;

export function analyze({ name, source, files: input }) {
  const files = input.map((f) => {
    const language = languageOf(f.path);
    const text = f.text ?? '';
    return {
      path: f.path, size: f.size, status: f.status, language, text,
      lines: text ? text.split('\n').length : 0,
      isCode: CODE_LANGS.has(language) && f.status === 'read',
      isTest: TEST.test(f.path),
      symbols: text ? findSymbols(text, language) : [],
    };
  }).sort((a, b) => a.path.localeCompare(b.path));
  const byPath = new Map(files.map((f) => [f.path, f]));

  const links = linkFiles(files.filter((f) => f.text));
  for (const f of files) { f.uses = []; f.usedBy = []; f.external = []; }
  for (const [path, l] of links) {
    const f = byPath.get(path);
    f.uses = [...l.files];
    f.external = [...l.external];
    for (const target of l.files) byPath.get(target).usedBy.push(path);
  }

  const manifests = readManifests(files);
  const tech = findTech(manifests, files);
  const routes = findRoutes(files);
  const models = findModels(files);
  const settings = findSettings(files);
  for (const f of files) { f.role = roleOf(f, routes, models); f.about = describeFile(f, routes, models); }

  const entries = findEntries(files, manifests, name);
  let reach = reachFrom(entries.map((e) => e.path), byPath);
  for (const e of entries.filter((x) => x.score > 50).slice(0, 3)) { const f = byPath.get(e.path); f.about = `A starting point. ${f.about}`; }
  // Frameworks open some files by themselves when a URL is visited. Nothing imports those files.
  const openedByUrl = [...new Set(routes.map((r) => r.file))].filter((path) => !reach.has(path));
  reach = reachFrom([...entries.map((e) => e.path), ...openedByUrl], byPath);
  const languages = countLanguages(files);
  const project = describeProject({ name, files, manifests, tech, languages, routes, models });
  const map = buildMap(files, entries, openedByUrl);

  return {
    name, source, analyzedAt: new Date().toISOString(),
    summary: project.summary, description: project.description, kind: project.kind,
    counts: {
      files: files.length, code: files.filter((f) => f.isCode).length,
      lines: files.filter((f) => f.isCode).reduce((n, f) => n + f.lines, 0),
      tests: files.filter((f) => f.isTest && f.isCode).length,
      links: files.reduce((n, f) => n + f.uses.length, 0), reached: reach.size,
    },
    languages, tech, entries, openedByUrl, routes, models, settings,
    run: howToRun(files, manifests, entries),
    folders: describeFolders(files), map,
    keyFiles: keyFiles(files),
    readingOrder: readingOrder(files, entries, byPath, routes, models),
    files: files.map(({ text, isCode, ...f }) => ({ ...f, symbols: f.symbols.slice(0, 40) })),
  };
}

// ---------- libraries and project files

function readManifests(files) {
  const found = [];
  const add = (f, type, data) => found.push({ path: f.path, dir: p.dirname(f.path), type, deps: [], scripts: {}, ...data });
  for (const f of files) {
    if (!f.text || f.isTest || SIDE.test(f.path)) continue;
    const base = p.basename(f.path);
    const lines = f.text.split('\n');
    if (base === 'package.json') {
      const j = parseJsonc(f.text);
      if (!j || typeof j !== 'object') continue;
      const names = (o) => (o && typeof o === 'object' ? Object.keys(o) : []);
      add(f, 'npm', { name: j.name, description: j.description, main: j.main, module: j.module, bin: j.bin, private: j.private, packed: Boolean(j.exports || j.files), workspaces: Boolean(j.workspaces),
        scripts: Object.fromEntries(Object.entries(j.scripts ?? {}).filter(([, v]) => typeof v === 'string')),
        deps: [...names(j.dependencies), ...names(j.peerDependencies)], devDeps: names(j.devDependencies) });
    } else if (/^requirements.*\.txt$/.test(base)) {
      add(f, 'pip', { deps: lines.map((l) => /^\s*([A-Za-z][\w.-]*)/.exec(l)?.[1]).filter(Boolean) });
    } else if (base === 'pyproject.toml') {
      const deps = [];
      for (const [, body] of all(/^(?:dependencies|dev|test)\s*=\s*\[([\s\S]*?)^\s*\]|^dependencies\s*=\s*\[(.*)\]/gm, f.text).map((m) => [0, m[1] ?? m[2]])) {
        for (const [, d] of all(/["']([A-Za-z][\w.-]*)/g, body)) deps.push(d);
      }
      for (const [, body] of all(/^\[tool\.poetry(?:\.group\.\w+)?\.dependencies\]\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm, f.text)) {
        for (const [, d] of all(/^([\w.-]+)\s*=/gm, body)) if (d !== 'python') deps.push(d);
      }
      const scripts = /^\[(?:project|tool\.poetry)\.scripts\]\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(f.text)?.[1] ?? '';
      add(f, 'pip', { deps, packed: /^\[build-system\]/m.test(f.text) && /^\[project\]/m.test(f.text), name: /^name\s*=\s*["'](.+?)["']/m.exec(f.text)?.[1], description: /^description\s*=\s*["'](.+?)["']/m.exec(f.text)?.[1],
        targets: all(/^[\w-]+\s*=\s*["']([\w.]+):/gm, scripts).map((m) => m[1]) });
    } else if (base === 'Pipfile') add(f, 'pip', { deps: all(/^([\w.-]+)\s*=/gm, f.text).map((m) => m[1]).filter((d) => !['url', 'name', 'verify_ssl', 'python_version'].includes(d)) });
    else if (base === 'go.mod') add(f, 'go', { name: /^module\s+(\S+)/m.exec(f.text)?.[1], deps: all(/^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/\S+)\s+v[^\n/]*$/gm, f.text).map((m) => m[1]) });
    else if (base === 'Cargo.toml') {
      const deps = all(/^\[(?:workspace\.)?(?:dev-)?dependencies\]\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm, f.text).flatMap((m) => all(/^([\w-]+)\s*[=.]/gm, m[1]).map((x) => x[1]));
      add(f, 'cargo', { deps, name: /^name\s*=\s*"(.+?)"/m.exec(f.text)?.[1], description: /^description\s*=\s*"(.+?)"/m.exec(f.text)?.[1] });
    } else if (base === 'Gemfile') add(f, 'ruby', { deps: all(/^\s*gem\s+['"]([^'"]+)/gm, f.text).map((m) => m[1]) });
    else if (base === 'composer.json') {
      const j = parseJsonc(f.text);
      if (j) add(f, 'php', { name: j.name, description: j.description, deps: Object.keys({ ...j.require, ...j['require-dev'] }).filter((d) => d.includes('/')) });
    } else if (base === 'pom.xml') add(f, 'maven', { deps: all(/<artifactId>([^<]+)<\/artifactId>/g, f.text).map((m) => m[1]) });
    else if (/^build\.gradle(\.kts)?$/.test(base)) add(f, 'gradle', { deps: all(/(?:implementation|api|compile|testImplementation)[\s(]+["']([^:"']+):([^:"']+)/g, f.text).map((m) => m[2]) });
    else if (base === 'pubspec.yaml') {
      const block = /^dependencies:\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(f.text)?.[1] ?? '';
      add(f, 'dart', { deps: all(/^ {2}([\w]+):/gm, block).map((m) => m[1]), name: /^name:\s*(.+)/m.exec(f.text)?.[1], description: /^description:\s*["']?(.+?)["']?$/m.exec(f.text)?.[1] });
    }
  }
  return found.sort((a, b) => a.path.split('/').length - b.path.split('/').length);
}

function findTech(manifests, files) {
  const usage = new Map();
  for (const f of files) for (const x of f.external) usage.set(x, (usage.get(x) ?? 0) + 1);
  const known = new Map();
  const other = new Set();
  for (const m of manifests) {
    for (const dep of [...m.deps, ...(m.devDeps ?? [])]) {
      const lib = lookupLibrary(dep);
      const used = usage.get(dep) ?? usage.get(dep.replaceAll('-', '_').toLowerCase()) ?? 0;
      if (!lib) { other.add(dep); continue; }
      const prev = known.get(lib.label);
      if (prev) { if (!prev.packages.includes(dep)) { prev.packages.push(dep); prev.usedIn += used; } } else known.set(lib.label, { ...lib, packages: [dep], usedIn: used, from: m.path });
    }
  }
  const groups = CATEGORY_ORDER.map((category) => ({ category, items: [...known.values()].filter((t) => t.category === category).sort((a, b) => b.usedIn - a.usedIn) })).filter((g) => g.items.length);
  return { groups, other: [...other].sort() };
}

function countLanguages(files) {
  const totals = new Map();
  for (const f of files) if (f.language && f.status === 'read') totals.set(f.language, (totals.get(f.language) ?? 0) + f.lines);
  const sum = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
  return [...totals].sort((a, b) => b[1] - a[1]).map(([name, lines]) => ({ name, lines, percent: Math.round((lines / sum) * 1000) / 10 }));
}

// ---------- URLs, data, settings

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

function findRoutes(files) {
  const out = [];
  const seen = new Set();
  const add = (f, method, path, index = 0, kind = 'api') => {
    const key = `${method} ${path} ${f.path}`;
    if (seen.has(key) || out.length >= 400) return;
    seen.add(key);
    out.push({ method: method.toUpperCase(), path: path || '/', file: f.path, line: lineAt(f.text, index), kind });
  };
  for (const f of files) {
    if (!f.isCode || f.isTest || SIDE.test(f.path)) continue;
    const t = withoutComments(f.text, f.language);
    if (['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro'].includes(f.language)) {
      const next = /(?:^|\/)app\/(.*?)\/?(route|page)\.(?:tsx?|jsx?)$/.exec(f.path);
      const pages = /(?:^|\/)pages\/(.+)\.(?:tsx?|jsx?|vue|astro)$/.exec(f.path);
      const kit = /(?:^|\/)routes\/(.*?)\/?\+(page|server)\.(?:svelte|ts|js)$/.exec(f.path);
      const url = (x) => '/' + x.split('/').filter((s) => s && !/^\(.*\)$/.test(s) && s !== 'index').join('/');
      if (next?.[2] === 'page') add(f, 'page', url(next[1]), 0, 'page');
      else if (next || kit?.[2] === 'server') for (const m of all(/^export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/gm, t)) add(f, m[1], url((next ?? kit)[1]), m.index);
      else if (kit) add(f, 'page', url(kit[1]), 0, 'page');
      else if (pages && /export\s+default|<template|^---/m.test(t) && !/^_/.test(p.basename(pages[1]))) add(f, pages[1].startsWith('api/') ? 'any' : 'page', url(pages[1]), 0, pages[1].startsWith('api/') ? 'api' : 'page');
      for (const m of all(/\b(?:app|server|fastify|api|routes?|\w*[rR]outer)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*['"`](\/[^'"`\n]*)['"`]/g, t)) add(f, m[1], m[2], m.index);
      const prefix = /@Controller\(\s*['"`]([^'"`]*)/.exec(t)?.[1];
      if (/@Controller\(/.test(t)) for (const m of all(/@(Get|Post|Put|Patch|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?/g, t)) add(f, m[1], '/' + [prefix, m[2]].filter(Boolean).join('/').replace(/^\/+/, ''), m.index);
      for (const m of all(/<Route\b[^>]*?\bpath\s*=\s*\{?["'`]([^"'`]+)/g, t)) add(f, 'page', m[1], m.index, 'page');
      if (/createBrowserRouter|createRouter|RouterModule/.test(t)) for (const m of all(/\bpath\s*:\s*["'`]([^"'`\n]*)["'`]/g, t)) add(f, 'page', m[1], m.index, 'page');
    } else if (f.language === 'Python') {
      for (const m of all(/^\s*@\w+(?:\.\w+)?\.(get|post|put|patch|delete|route|websocket)\(\s*(?:path\s*=\s*)?['"]([^'"]*)['"]([^)]*)/gm, t)) {
        const method = m[1] === 'route' ? all(/['"](GET|POST|PUT|PATCH|DELETE)['"]/g, m[3]).map((x) => x[1]).join('/') || 'GET' : m[1];
        add(f, method, m[2], m.index);
      }
      if (/urls\.py$/.test(f.path)) for (const m of all(/\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]/g, t)) add(f, 'any', '/' + m[1], m.index);
    } else if (f.language === 'Go') {
      for (const m of all(/\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\(\s*"(\/[^"]*)"/g, t)) add(f, m[1], m[2], m.index);
      for (const m of all(/\.?Handle(?:Func)?\(\s*"(?:(GET|POST|PUT|PATCH|DELETE)\s+)?(\/[^"]*)"/g, t)) add(f, m[1] ?? 'any', m[2], m.index);
    } else if (['Java', 'Kotlin'].includes(f.language) && /@(Rest)?Controller\b/.test(t)) {
      const prefix = /@RequestMapping\(\s*(?:value\s*=\s*|path\s*=\s*)?\{?\s*"([^"]*)"/.exec(t)?.[1] ?? '';
      for (const m of all(/@(Get|Post|Put|Patch|Delete)Mapping(?:\(\s*(?:value\s*=\s*|path\s*=\s*)?\{?\s*"([^"]*)")?/g, t)) add(f, m[1], prefix + (m[2] ?? ''), m.index);
    } else if (f.language === 'PHP') {
      for (const m of all(/Route::(get|post|put|patch|delete|any)\(\s*['"]([^'"]*)/g, t)) add(f, m[1], '/' + m[2].replace(/^\//, ''), m.index);
    } else if (/config\/routes\.rb$/.test(f.path)) {
      for (const m of all(/^\s*(get|post|put|patch|delete)\s+['"]([^'"]+)/gm, t)) add(f, m[1], '/' + m[2].replace(/^\//, ''), m.index);
      for (const m of all(/^\s*resources?\s+:(\w+)/gm, t)) add(f, 'any', '/' + m[1], m.index);
    }
  }
  return out;
}

function findModels(files) {
  const out = [];
  const add = (f, name, index, fields = []) => { if (out.length < 200 && !out.some((m) => m.name === name && m.file === f.path)) out.push({ name, file: f.path, line: lineAt(f.text, index), fields: fields.slice(0, 30) }); };
  for (const f of files) {
    if (!f.text || f.isTest || SIDE.test(f.path)) continue;
    const t = f.isCode ? withoutComments(f.text, f.language) : f.text;
    if (f.language === 'Prisma') for (const m of all(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm, t)) add(f, m[1], m.index, all(/^\s+(\w+)\s+[A-Z]/gm, m[2]).map((x) => x[1]));
    else if (f.language === 'SQL') {
      for (const m of all(/create\s+table\s+(?:if\s+not\s+exists\s+)?["'`]?(?:\w+["'`]?\.["'`]?)?(\w+)["'`]?\s*\(([\s\S]*?)\n\s*\)/gi, t)) {
        add(f, m[1], m.index, all(/^\s*["'`]?(\w+)["'`]?\s+[A-Za-z]/gm, m[2]).map((x) => x[1]).filter((x) => !/^(primary|foreign|unique|constraint|check|key|index)$/i.test(x)));
      }
    } else if (f.language === 'Python') {
      for (const m of all(/^class\s+(\w+)\(([^)]*)\):([\s\S]*?)(?=^\S|$(?![\s\S]))/gm, t)) {
        if (!/\bmodels\.Model\b|\bdb\.Model\b|\btable\s*=\s*True/.test(m[2]) && !(/\bBase\b/.test(m[2]) && /__tablename__/.test(m[3]))) continue;
        add(f, m[1], m.index, all(/^ {4}(\w+)\s*(?::[^=\n]+)?=\s*(?:models\.|db\.|Column|mapped_column|Field|relationship)/gm, m[3]).map((x) => x[1]));
      }
    } else if (['JavaScript', 'TypeScript'].includes(f.language)) {
      for (const m of all(/\bmongoose\.model(?:<[^>]*>)?\(\s*['"`](\w+)/g, t)) add(f, m[1], m.index);
      if (/mongoose/.test(t)) for (const m of all(/(?<![.\w])model(?:<[^>]*>)?\(\s*['"`](\w+)/g, t)) add(f, m[1], m.index);
      for (const m of all(/\b(?:pg|mysql|sqlite)Table\(\s*['"`](\w+)/g, t)) add(f, m[1], m.index);
      for (const m of all(/@Entity\([^)]*\)\s*(?:export\s+)?(?:default\s+)?class\s+(\w+)/g, t)) add(f, m[1], m.index);
      for (const m of all(/\bsequelize\.define\(\s*['"`](\w+)/g, t)) add(f, m[1], m.index);
    } else if (['Java', 'Kotlin'].includes(f.language) && /@Entity\b/.test(t)) {
      const m = /\bclass\s+(\w+)/.exec(t);
      if (m) add(f, m[1], m.index);
    } else if (f.language === 'Ruby') for (const m of all(/^\s*class\s+(\w+)\s*<\s*ApplicationRecord/gm, t)) add(f, m[1], m.index);
    else if (f.language === 'PHP') for (const m of all(/^\s*class\s+(\w+)\s+extends\s+(?:Model|Authenticatable)\b/gm, t)) add(f, m[1], m.index);
  }
  // Migrations repeat tables that the code already describes, so SQL counts only when it is the sole source.
  const isSql = (m) => /\.sql$/i.test(m.file);
  const inCode = out.filter((m) => !isSql(m));
  if (inCode.length) return inCode;
  return out.filter((m, at) => out.findIndex((x) => x.name === m.name) === at);
}

function findSettings(files) {
  const found = new Map();
  const patterns = [/\bprocess\.env\.([A-Z][A-Z0-9_]+)/g, /\bprocess\.env\[['"]([A-Z][A-Z0-9_]+)/g, /\bimport\.meta\.env\.([A-Z][A-Z0-9_]+)/g,
    /\bos\.(?:environ(?:\.get)?|getenv)\s*[[(]\s*['"]([A-Z][A-Z0-9_]+)/g, /\bos\.(?:Getenv|LookupEnv)\("([A-Z][A-Z0-9_]+)/g, /\bENV(?:\.fetch\(|\[)\s*['"]([A-Z][A-Z0-9_]+)/g, /\benv::var\("([A-Z][A-Z0-9_]+)/g, /\bSystem\.getenv\("([A-Z][A-Z0-9_]+)/g];
  const add = (name, path, documented) => {
    const s = found.get(name) ?? { name, files: [], documented: false };
    if (documented) s.documented = true; else if (!s.files.includes(path)) s.files.push(path);
    found.set(name, s);
  };
  for (const f of files) {
    if (!f.text || f.isTest) continue;
    if (/(^|\/)\.env\.(example|sample|template|dist)$/.test(f.path)) for (const m of all(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm, f.text)) add(m[1], f.path, true);
    else if (f.isCode) for (const re of patterns) for (const m of all(re, f.text)) if (!['NODE_ENV', 'DEV', 'PROD', 'MODE'].includes(m[1])) add(m[1], f.path);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100);
}

// ---------- what each file is for

const ROLE_FOLDERS = [
  [/(^|\/)(controllers?|routes?|routers?|handlers?|endpoints?|api)\//i, 'server'], [/(^|\/)(models?|entities|schemas?|db|database|prisma|migrations|repositories)\//i, 'data'],
  [/(^|\/)(components?|pages|views|screens|layouts?|ui|widgets|templates)\//i, 'screen'], [/(^|\/)(config|settings)\//i, 'config'],
];
function roleOf(f, routes, models) {
  if (f.isTest) return 'test';
  if (CONFIG.test(f.path)) return 'config';
  if (f.language === 'CSS') return 'style';
  if (!f.isCode) return ['SQL', 'Prisma'].includes(f.language) ? 'data' : f.language === 'HTML' ? 'screen' : 'other';
  if (models.some((m) => m.file === f.path)) return 'data';
  const own = routes.filter((r) => r.file === f.path);
  if (own.some((r) => r.kind === 'api')) return 'server';
  if (own.length || (/\.(tsx|jsx|vue|svelte|astro)$/.test(f.path))) return 'screen';
  return ROLE_FOLDERS.find(([re]) => re.test(f.path))?.[1] ?? 'logic';
}

/** The first sentence of the comment at the top of a file, when its author wrote a useful one. */
function leadingComment(f) {
  const t = f.text.slice(0, 3000).replace(/^#!.*\n/, '').replace(/^\s*(['"])use \w+\1;?\s*/, '').trimStart();
  let raw = null;
  if (f.language === 'Python') raw = /^(?:#[^\n]*\n\s*)*[rR]?("""|''')([\s\S]*?)\1/.exec(t)?.[2] ?? /^((?:#[^\n]*\n)+)/.exec(t)?.[1];
  else if (f.language === 'Ruby') raw = /^((?:#[^\n]*\n)+)/.exec(t)?.[1];
  else raw = /^\/\*+([\s\S]*?)\*\//.exec(t)?.[1] ?? /^((?:\/\/[^\n]*\n)+)/.exec(t)?.[1];
  if (!raw) return null;
  const text = raw.split('\n').map((l) => l.replace(/^\s*(?:\/\/[/!]?|\*|#)\s?/, '').trim()).filter((l) => !/^@(?!file|fileoverview|description)/.test(l)).join(' ').replace(/@(fileoverview|file|description)\s*/, '').replace(/\s+/g, ' ').trim();
  if (text.length < 15 || /copyright|licen[sc]e|eslint|prettier|ts-(no)?check|coding[:=]|generated|SPDX|<reference|module dependencies|frozen_string|import |require\(|[{};=]{1}/i.test(text.slice(0, 200))) return null;
  const sentence = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  return sentence.length > 180 ? sentence.slice(0, 177).trimEnd() + '…' : sentence;
}

function describeFile(f, routes, models) {
  const base = p.basename(f.path);
  if (f.status === 'secret') return 'Private settings or keys. Unfold does not open this file.';
  const known = fileMeaning(base);
  if (known) return known;
  if (f.status === 'generated') return 'Created automatically by a tool. There is no need to read it.';
  if (f.status === 'binary') return 'An image, font or other media file.';
  if (f.status === 'large') return 'Too large to read here.';
  if (f.isCode && !f.isTest) {
    const comment = leadingComment(f);
    if (comment) return comment;
  }
  if (f.isTest) return f.isCode ? `Tests${/^(index|test)\./.test(base) ? '' : ` for ${base.replace(/^test_|[._-](test|spec)|_test|Tests?(?=\.)/g, '').replace(/\.\w+$/, '')}`}.` : 'Used by the tests.';
  const own = routes.filter((r) => r.file === f.path);
  const data = models.filter((m) => m.file === f.path);
  if (data.length) return `Describes the data for ${list(data.map((m) => m.name))}.`;
  if (own.length && own[0].kind === 'page') return own.length === 1 ? `The page shown at ${own[0].path}.` : `Connects ${plural(own.length, 'URL')} to their screens: ${list(own.map((r) => r.path))}.`;
  if (own.length) return `Answers requests to ${list([...new Set(own.map((r) => r.path))])}.`;
  if (f.isCode) {
    const isComponent = /\.(tsx|jsx)$/.test(f.path);
    const pub = f.symbols.filter((s) => s.exported);
    const names = (pub.length ? pub : f.symbols.filter((s) => s.kind !== 'value')).map((s) => s.name);
    if (/\.(vue|svelte|astro)$/.test(f.path)) return `The ${base.replace(/\.\w+$/, '')} screen piece.`;
    if (isComponent) { const parts = names.filter((n) => /^[A-Z]/.test(n)); if (parts.length) return `Draws ${list(parts)} on the screen.`; }
    if (/^use[A-Z]/.test(base)) return `A reusable piece of screen behaviour: ${base.replace(/\.\w+$/, '')}.`;
    if (/^(index|__init__|mod)\.\w+$/.test(base) && !names.length && f.lines < 30) return f.uses.length ? `Gathers ${plural(f.uses.length, 'file')} from this folder so others can use them.` : 'Marks this folder as a module.';
    if (names.length) return `Defines ${list(names)}.`;
    if (f.uses.length) return `Uses ${list(f.uses.map((u) => p.basename(u)))}.`;
    return `A short ${f.language} file.`;
  }
  if (f.language === 'CSS') return 'Visual styling.';
  if (f.language === 'HTML') return 'A web page.';
  if (f.language === 'SQL') return 'Database commands.';
  const ext = p.extname(base).toLowerCase();
  if (['.md', '.mdx', '.rst', '.txt'].includes(ext)) return 'Written notes.';
  if (['.yml', '.yaml', '.toml', '.ini', '.json'].includes(ext)) return /\.github\/workflows\//.test(f.path) ? 'An automatic task that GitHub runs.' : 'Settings or data.';
  return 'A supporting file.';
}

// ---------- where it starts and how it spreads

const CONVENTIONS = [
  [/^(src\/)?main\.(tsx?|jsx?)$/, 90, 'The first script the browser loads.'], [/^src\/index\.(tsx|jsx)$/, 90, 'The first script the browser loads.'],
  [/^(src\/)?app\/layout\.(tsx|jsx|js)$/, 88, 'Next.js wraps every page in this layout.'], [/^(src\/)?app\/page\.(tsx|jsx|js)$/, 86, 'The home page.'],
  [/^(src\/)?pages\/_app\.(tsx|jsx|js)$/, 88, 'Next.js runs this around every page.'], [/^(src\/)?pages\/index\.(tsx|jsx|js|vue|astro)$/, 86, 'The home page.'],
  [/^src\/routes\/\+layout\.svelte$/, 88, 'Wraps every page.'], [/^src\/routes\/\+page\.svelte$/, 86, 'The home page.'],
  [/^(src\/)?(server|app|index)\.(ts|js|mjs|cjs)$/, 80, 'Starts the program.'], [/^manage\.py$/, 92, 'Django starts here when you run a command.'],
  [/^(src\/|app\/)?(main|app|run|server)\.py$/, 88, 'Starts the program.'], [/^([\w-]+\/)?wsgi\.py$/, 60, 'A production web server starts here.'], [/^(src\/)?[\w-]+\/__main__\.py$/, 85, 'Runs when the package is started from the terminal.'],
  [/^main\.go$/, 92, 'Starts the program.'], [/^cmd\/([\w-]+\/)?main\.go$/, 90, 'Starts one of the project’s programs.'], [/^src\/main\.rs$/, 92, 'Starts the program.'], [/^src\/lib\.rs$/, 80, 'The library’s front door.'], [/^src\/bin\/[\w-]+\.rs$/, 78, 'Starts one of the project’s programs.'],
  [/^lib\/main\.dart$/, 92, 'Starts the app.'], [/^config\/routes\.rb$/, 80, 'Rails looks here first to decide which code answers each URL.'], [/^public\/index\.php$/, 90, 'Every web request arrives here first.'], [/^index\.php$/, 85, 'Every web request arrives here first.'],
  [/(^|\/)Program\.cs$/, 90, 'Starts the program.'], [/(^|\/)\w+App\.swift$/, 88, 'Starts the app.'], [/^(public\/)?index\.html$/, 70, 'The web page the browser opens first.'],
];

function findEntries(files, manifests, name) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const found = new Map();
  const add = (path, score, why) => {
    const f = byPath.get(path);
    if (!f || f.status !== 'read' || f.isTest || (!f.isCode && f.language !== 'HTML')) return false;
    if (!found.has(path) || found.get(path).score < score) found.set(path, { path, score, why });
    return true;
  };
  const roots = [...new Set(['.', ...manifests.map((m) => m.dir)])];
  for (const m of manifests) {
    const depth = m.dir === '.' ? 0 : 4;
    for (const [cmd, line] of Object.entries(m.scripts)) {
      if (!/^(start|dev|serve|server)(:|$)/.test(cmd)) continue;
      const file = /\b(?:node|nodemon|tsx|ts-node|bun(?: run)?|deno run)\b(?:\s+-{1,2}[\w-]+(?:=\S+)?)*\s+(?:watch\s+)?([\w./-]+\.\w+|[\w./-]+)/.exec(line)?.[1];
      if (file) for (const x of [file, file + '.js', file + '.ts', file + '/index.js']) if (add(p.join(m.dir, x), 98 - depth, `Runs when you type “npm ${cmd === 'start' ? 'start' : 'run ' + cmd}”.`)) break;
    }
    const bins = typeof m.bin === 'string' ? [m.bin] : Object.values(m.bin ?? {}).filter((x) => typeof x === 'string');
    for (const b of bins) add(p.join(m.dir, b), 94 - depth, 'Runs when someone uses this project’s terminal command.');
    for (const x of [m.module, m.main]) if (typeof x === 'string') for (const c of [x, x + '.js', x + '/index.js']) if (add(p.join(m.dir, c), 87 - depth, 'What other projects get when they import this one.')) break;
    for (const t of m.targets ?? []) { const x = t.replaceAll('.', '/'); for (const c of [x + '.py', x + '/__init__.py', 'src/' + x + '.py', 'src/' + x + '/__init__.py']) if (add(p.join(m.dir, c), 94, 'Runs when someone uses this project’s terminal command.')) break; }
  }
  for (const f of files) {
    if (SIDE.test(f.path)) continue;
    for (const root of roots) {
      if (root !== '.' && !f.path.startsWith(root + '/')) continue;
      const rel = root === '.' ? f.path : f.path.slice(root.length + 1);
      const hit = CONVENTIONS.find(([re]) => re.test(rel));
      const serves = /\.listen\(|createServer|process\.argv|NestFactory/.test(f.text);
      if (hit) add(f.path, hit[1] - (root === '.' ? 0 : 4), serves && /browser/.test(hit[2]) ? 'Starts the program.' : hit[2]);
    }
    if (['Java', 'Kotlin'].includes(f.language) && /@SpringBootApplication/.test(f.text)) add(f.path, 95, 'Starts the program.');
  }
  // An app that starts itself on a port is a real starting point even with an unusual name.
  for (const f of files) if (f.isCode && !SIDE.test(f.path) && /\b(?:app|server)\.listen\(|uvicorn\.run\(|\bapp\.run\(/.test(f.text)) add(f.path, 82, 'Starts a web server.');
  if (!found.size) {
    const best = files.filter((f) => f.isCode && !f.isTest && !SIDE.test(f.path) && !CONFIG.test(f.path)).map((f) => ({ f, n: reachFrom([f.path], byPath).size * 2 - f.usedBy.length + (p.basename(f.path).replace(/\.\w+$/, '') === name ? 1000 : 0) })).sort((a, b) => b.n - a.n)[0];
    if (best) add(best.f.path, 50, p.basename(best.f.path).startsWith(name + '.') ? 'No standard starting file was found. This file is named after the project, so it is a good place to begin.' : 'No standard starting file was found. This one connects to the most other files.');
  }
  return [...found.values()].sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, 8);
}

function reachFrom(starts, byPath) {
  const depth = new Map(starts.map((s) => [s, 0]));
  const queue = [...starts];
  for (let i = 0; i < queue.length; i++) for (const n of byPath.get(queue[i]).uses) if (!depth.has(n)) { depth.set(n, depth.get(queue[i]) + 1); queue.push(n); }
  return depth;
}

// ---------- folders and the map

function describeFolders(files) {
  const stats = new Map();
  for (const f of files) {
    for (let d = p.dirname(f.path); d !== '.'; d = p.dirname(d)) {
      const s = stats.get(d) ?? { path: d, files: 0, roles: {} };
      s.files++; s.roles[f.role] = (s.roles[f.role] ?? 0) + 1;
      stats.set(d, s);
    }
  }
  const words = { screen: 'screens and interface pieces', server: 'code that answers requests', data: 'data definitions', logic: 'working code', test: 'tests', style: 'styling', config: 'settings', other: 'supporting files' };
  return Object.fromEntries([...stats].map(([path, s]) => {
    const top = Object.entries(s.roles).sort((a, b) => b[1] - a[1])[0][0];
    return [path, { files: s.files, about: folderMeaning(p.basename(path)) ?? `Mostly ${words[top]}.`, role: top }];
  }));
}

const shortPath = (path) => { const parts = path.split('/'); return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : path; };

/** Groups files into a handful of areas and works out which area uses which. */
function buildMap(files, entries, openedByUrl) {
  const code = files.filter((f) => !f.isTest && !SIDE.test(f.path) && (f.isCode || ['Prisma', 'HTML'].includes(f.language)) && f.role !== 'config');
  if (!code.length) return { areas: [], edges: [] };
  let groups = new Map([['', code]]);
  const split = (key) => {
    const next = new Map();
    for (const f of groups.get(key)) {
      const rest = key ? f.path.slice(key.length + 1) : f.path;
      const sub = rest.includes('/') ? (key ? key + '/' : '') + rest.split('/')[0] : key + '/*';
      if (!next.has(sub)) next.set(sub, []);
      next.get(sub).push(f);
    }
    return next;
  };
  const done = new Set();
  while (groups.size < 12) {
    const [key] = [...groups].filter(([k, v]) => !k.endsWith('/*') && !done.has(k) && v.length > Math.max(3, code.length / 8)).sort((a, b) => b[1].length - a[1].length)[0] ?? [];
    if (key === undefined) break;
    const parts = split(key);
    if (groups.size - 1 + parts.size > 16) { done.add(key); continue; }
    groups.delete(key);
    for (const [k, v] of parts) groups.set(k, v);
  }
  // Flat projects (one folder of files) are clearer file by file.
  if (groups.size < 3 && code.length <= 16) groups = new Map(code.map((f) => [f.path, [f]]));
  const areaOf = new Map();
  for (const [k, v] of groups) for (const f of v) areaOf.set(f.path, k);
  const edges = new Map();
  for (const f of code) for (const u of f.uses) {
    const a = areaOf.get(f.path), b = areaOf.get(u);
    if (b === undefined || a === b) continue;
    edges.set(`${a}\n${b}`, (edges.get(`${a}\n${b}`) ?? 0) + 1);
  }
  const edgeList = [...edges].map(([k, count]) => { const [from, to] = k.split('\n'); return { from, to, count }; });
  const level = new Map();
  let queue = [...new Set([...entries.slice(0, 3).map((e) => e.path), ...openedByUrl].map((path) => areaOf.get(path)).filter((x) => x !== undefined))];
  queue.forEach((k) => level.set(k, 0));
  const started = new Set(queue);
  while (queue.length) {
    const next = [];
    for (const k of queue) for (const e of edgeList) if (e.from === k && !level.has(e.to)) { level.set(e.to, level.get(k) + 1); next.push(e.to); }
    queue = next;
  }
  const areas = [...groups].map(([key, v]) => {
    const roles = {};
    for (const f of v) roles[f.role] = (roles[f.role] ?? 0) + 1;
    const single = v.length === 1;
    const folder = key.replace(/\/\*$/, '');
    return {
      key, label: single ? v[0].path : folder ? folder + '/' : 'Files at the root',
      name: single ? p.basename(v[0].path) : folder ? p.basename(folder) + '/' : 'Files at the root',
      parent: [single ? v[0].path : folder].map((x) => (x.includes('/') ? shortPath(p.dirname(x)) + '/' : ''))[0],
      files: v.length, role: Object.entries(roles).sort((a, b) => b[1] - a[1])[0][0],
      about: single ? v[0].about : key.endsWith('/*') ? `${plural(v.length, 'file')}: ${list(v.map((f) => p.basename(f.path)))}.` : folderMeaning(p.basename(key)) ?? `${plural(v.length, 'file')}: ${list(v.map((f) => p.basename(f.path)))}.`,
      level: level.get(key) ?? null, start: started.has(key), paths: v.map((f) => f.path).slice(0, 200),
    };
  });
  return { areas, edges: edgeList, main: areaOf.get(entries[0]?.path) };
}

function keyFiles(files) {
  return files.filter((f) => f.isCode && !f.isTest && !SIDE.test(f.path)).map((f) => ({ path: f.path, usedBy: f.usedBy.filter((u) => !TEST.test(u)).length, about: f.about }))
    .filter((f) => f.usedBy > 1).sort((a, b) => b.usedBy - a.usedBy).slice(0, 8);
}

function readingOrder(files, entries, byPath, routes, models) {
  const steps = [];
  const add = (path, why) => { if (path && !steps.some((s) => s.path === path)) steps.push({ path, why, about: byPath.get(path).about }); };
  add(files.find((f) => /^readme(\.\w+)?$/i.test(f.path) && f.text)?.path, 'Read what the authors say the project does.');
  add(files.find((f) => /^(package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|pubspec\.yaml)$/.test(f.path))?.path, 'See its commands and the libraries it relies on.');
  entries.slice(0, 2).forEach((e) => add(e.path, e.why));
  const depth = reachFrom(entries.slice(0, 2).map((e) => e.path), byPath);
  const near = [...depth].filter(([path, d]) => d > 0 && byPath.get(path).isCode && byPath.get(path).lines > 5)
    .map(([path, d]) => ({ path, d, score: byPath.get(path).uses.length + byPath.get(path).usedBy.length * 1.5 - d * 3 })).sort((a, b) => b.score - a.score);
  near.slice(0, 3).sort((a, b) => a.d - b.d).forEach((n) => add(n.path, n.d === 1 ? 'The starting file uses this directly, and much of the project connects through it.' : `A busy junction, ${n.d} steps from the start.`));
  const busiest = (items) => Object.entries(Object.groupBy(items, (x) => x.file)).sort((a, b) => b[1].length - a[1].length)[0];
  const r = busiest(routes.filter((x) => x.kind === 'api'));
  if (r) add(r[0], `See how requests are answered. ${plural(r[1].length, 'route is', 'routes are')} defined here.`);
  const m = busiest(models);
  if (m) add(m[0], 'Learn what information the project stores.');
  add(files.filter((f) => f.isTest && f.isCode && f.uses.length).sort((a, b) => b.lines - a.lines)[0]?.path, 'Tests show how the code is meant to be used.');
  return steps;
}

// ---------- running it, and the summary

function howToRun(files, manifests, entries) {
  const has = (re) => files.find((f) => re.test(f.path));
  const steps = [];
  const rootOf = (type) => manifests.find((m) => m.type === type);
  const inDir = (m) => (m.dir === '.' ? '' : `cd ${/^[\w./-]+$/.test(m.dir) ? m.dir : `'${m.dir.replaceAll("'", "'\\''")}'`} && `);
  const env = has(/(^|\/)\.env\.(example|sample|template|dist)$/);
  if (env) steps.push({ title: 'Create your settings file', command: null, note: `Copy ${env.path} to a file named .env in the same folder, then fill in the values.` });
  const npm = manifests.find((m) => m.type === 'npm' && ['dev', 'start', 'serve'].some((s) => m.scripts[s])) ?? rootOf('npm');
  if (npm) {
    const tool = has(/^pnpm-lock\.yaml$/) ? 'pnpm' : has(/^yarn\.lock$/) ? 'yarn' : has(/^bun\.lockb?$/) ? 'bun' : 'npm';
    if (npm.deps.length || npm.devDeps?.length || npm.workspaces) steps.push({ title: 'Install the libraries', command: `${tool === 'npm' ? inDir(npm) : ''}${tool} install`, note: 'Downloads everything listed in package.json.' });
    const start = ['dev', 'start', 'serve'].find((s) => npm.scripts[s]);
    if (start) steps.push({ title: 'Start it', command: `${inDir(npm)}${tool} run ${start}`, note: `Runs: ${npm.scripts[start]}` });
    if (npm.scripts.test && !/no test specified/.test(npm.scripts.test)) steps.push({ title: 'Run the tests', command: `${inDir(npm)}${tool} run test`, note: `Runs: ${npm.scripts.test}` });
  }
  const pip = rootOf('pip');
  if (pip) {
    const uv = has(/(^|\/)uv\.lock$/);
    steps.push(uv ? { title: 'Install the Python libraries', command: `${inDir(pip)}uv sync`, note: 'Uses the uv tool, which this project is set up for.' }
      : { title: 'Install the Python libraries', command: inDir(pip) + (/requirements/.test(pip.path) ? `pip install -r ${p.basename(pip.path)}` : 'pip install -e .'), note: 'Use a virtual environment first, so these stay separate from other projects.' });
    const manage = has(/(^|\/)manage\.py$/);
    const main = files.find((f) => f.path === entries.find((e) => /(^|\/)(main|app|run|server)\.py$/.test(e.path) && !/^src\/[^/]+\//.test(e.path))?.path);
    const home = main && (manifests.filter((m) => m.type === 'pip' && m.dir !== '.' && main.path.startsWith(m.dir + '/')).sort((a, b) => b.dir.length - a.dir.length)[0] ?? { dir: '.' });
    const rel = main && (home.dir === '.' ? main.path : main.path.slice(home.dir.length + 1));
    const prefix = main && inDir(home) + (uv ? 'uv run ' : '');
    if (manage) steps.push({ title: 'Start it', command: `${uv ? 'uv run ' : ''}python ${manage.path} runserver`, note: 'Starts Django’s development server.' });
    else if (main && /FastAPI\(/.test(main.text)) steps.push({ title: 'Start the Python server', command: `${prefix}uvicorn ${rel.replace(/\.py$/, '').replaceAll('/', '.')}:${/^(\w+)\s*(?::\s*\w+\s*)?=\s*FastAPI\(/m.exec(main.text)?.[1] ?? 'app'} --reload`, note: 'Starts the FastAPI server.' });
    else if (main) steps.push({ title: 'Start it', command: `${prefix}python ${rel}`, note: 'Runs the main Python file.' });
  }
  const spring = files.some((f) => ['Java', 'Kotlin'].includes(f.language) && /@SpringBootApplication/.test(f.text));
  if (has(/^mvnw$/) || rootOf('maven')) steps.push({ title: spring ? 'Start it' : 'Build it', command: `${has(/^mvnw$/) ? './mvnw' : 'mvn'} ${spring ? 'spring-boot:run' : 'package'}`, note: 'Maven downloads the libraries by itself. Java must be installed.' });
  else if (has(/^gradlew$/) || rootOf('gradle')) steps.push({ title: spring ? 'Start it' : 'Build it', command: `${has(/^gradlew$/) ? './gradlew' : 'gradle'} ${spring ? 'bootRun' : 'build'}`, note: 'Gradle downloads the libraries by itself. Java must be installed.' });
  if (rootOf('go')) { const m = has(/^main\.go$/) ? '.' : has(/^cmd\/([\w-]+\/)?main\.go$/)?.path; if (m) steps.push({ title: 'Start it', command: `go run ${m === '.' ? '.' : './' + p.dirname(m)}`, note: 'Builds and runs the Go program.' }); steps.push({ title: 'Run the tests', command: 'go test ./...', note: 'Runs every Go test.' }); }
  if (rootOf('cargo')) steps.push({ title: has(/^src\/main\.rs$/) ? 'Start it' : 'Build it', command: has(/^src\/main\.rs$/) ? 'cargo run' : 'cargo build', note: 'Cargo downloads the libraries by itself.' });
  if (rootOf('ruby')) { steps.push({ title: 'Install the Ruby libraries', command: 'bundle install', note: 'Downloads everything listed in the Gemfile.' }); if (has(/^bin\/rails$/)) steps.push({ title: 'Start it', command: 'bin/rails server', note: 'Starts the Rails server.' }); }
  if (rootOf('php')) steps.push({ title: 'Install the PHP libraries', command: 'composer install', note: 'Downloads everything listed in composer.json.' });
  if (rootOf('dart')) steps.push({ title: 'Start it', command: 'flutter run', note: 'Runs the app on a connected device or simulator.' });
  const compose = has(/^(docker-)?compose[^/]*\.ya?ml$/);
  if (compose) steps.push({ title: 'Or run it with Docker', command: 'docker compose up', note: `Uses ${compose.path} to start everything together.` });
  const commands = manifests.filter((m) => m.type === 'npm' && Object.keys(m.scripts).length).slice(0, 6).map((m) => ({ file: m.path, scripts: Object.entries(m.scripts).slice(0, 30).map(([name, line]) => ({ name, line })) }));
  return { steps, commands };
}

function describeProject({ name, files, manifests, tech, languages, routes, models }) {
  const frameworks = tech.groups.find((g) => g.category === 'Framework')?.items.map((t) => t.label) ?? [];
  const has = (...names) => names.some((n) => frameworks.includes(n));
  const front = has('Next.js', 'React', 'Vue', 'Nuxt', 'Svelte', 'SvelteKit', 'Angular', 'Astro');
  const back = has('Express', 'Fastify', 'Koa', 'Hono', 'NestJS', 'Django', 'Flask', 'FastAPI', 'Ruby on Rails', 'Sinatra', 'Laravel', 'Gin', 'Echo', 'Fiber', 'Chi', 'Spring Boot', 'Actix Web', 'Axum') || routes.some((r) => r.kind === 'api');
  const root = manifests.find((m) => m.dir === '.');
  const runs = ['start', 'dev', 'serve'].some((x) => root?.scripts[x]);
  const isLibrary = root && (
    (root.type === 'npm' && !root.private && !root.bin && root.name && !runs && (root.main || root.module || root.packed || files.some((f) => f.path === 'index.js')))
    || (root.type === 'pip' && root.packed && !files.some((f) => /^(app\/|backend\/.*)?(main|manage|app)\.py$/.test(f.path)))
    || (root.type === 'go' && !files.some((f) => f.language === 'Go' && !f.isTest && /^package main\b/m.test(f.text)))
    || (root.type === 'cargo' && files.some((f) => f.path === 'src/lib.rs') && !files.some((f) => f.path === 'src/main.rs')));
  const kind = isLibrary ? 'library' : has('React Native', 'Expo', 'Flutter') ? 'phone app' : has('Electron') ? 'desktop app'
    : front && back ? 'web app with its own server' : front ? 'website or web app' : back ? 'web server'
      : has('Cobra', 'clap', 'Commander', 'Click', 'Typer') || manifests.some((m) => m.bin || m.targets?.length) ? 'command-line tool'
        : files.some((f) => /^(public\/)?index\.html$/.test(f.path)) ? 'website' : manifests.some((m) => m.type === 'npm' && m.main && !m.private) ? 'library' : 'software project';
  const code = languages.find((l) => CODE_LANGS.has(l.name));
  // React is implied by the frameworks built on top of it.
  const shown = frameworks.filter((f) => !(f === 'React' && has('Next.js', 'React Native', 'Expo')) && !(f === 'Vue' && has('Nuxt')) && !(f === 'Svelte' && has('SvelteKit')) && !((front || back) && ['Click', 'Typer', 'Commander', 'Cobra', 'clap'].includes(f)));
  const summary = [`${name} is a ${kind}${shown.length ? ` built with ${list(shown)}` : ''}${code ? `, written mainly in ${code.name}` : ''}.`];
  const pages = routes.filter((r) => r.kind === 'page').length, apis = routes.filter((r) => r.kind === 'api').length;
  const facts = [pages && plural(pages, 'page'), apis && plural(apis, 'API route'), models.length && plural(models.length, 'kind of stored data', 'kinds of stored data')].filter(Boolean);
  if (facts.length) summary.push(`It has ${list(facts)}.`);
  const readme = files.find((f) => /^readme(\.\w+)?$/i.test(f.path) && f.text)?.text ?? '';
  const own = manifests.find((m) => typeof m.description === 'string' && m.description.length > 10)?.description;
  return { kind, summary: summary.join(' '), description: own ?? firstParagraph(readme) };
}

function firstParagraph(md) {
  const clean = md.replace(/```[\s\S]*?```/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '');
  for (const block of clean.split(/\n\s*\n/)) {
    const text = block.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim();
    if (/^##\s/.test(block.trim())) return null; // later sections are instructions, not a description
    if (text.length > 40 && !/^(#|[-+|=]|\d+\.|\[!)|:$|^(run|install|click|see|clone|note|warning)\b/i.test(text)) return text.length > 320 ? text.slice(0, 317).trimEnd() + '…' : text;
  }
  return null;
}
