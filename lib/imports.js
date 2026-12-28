// Works out which files use which other files, by reading import statements.
import { posix as p } from 'node:path';

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.json', '.css', '.scss'];
const JS_LANGS = new Set(['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro']);
const norm = (path) => p.normalize(path).replace(/^\.\//, '').replace(/\/$/, '');
const all = (re, text) => [...text.matchAll(re)];

export function parseJsonc(text) {
  try { return JSON.parse(text); } catch { /* try again without comments */ }
  try {
    const clean = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? '').replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, s, c) => s ?? c);
    return JSON.parse(clean);
  } catch { return null; }
}

/** files: [{path, text, language, symbols}] -> Map(path -> { files:Set, external:Set }) */
export function linkFiles(files) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const byName = new Map();
  for (const f of files) {
    const name = p.basename(f.path).toLowerCase();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(f.path);
  }
  const has = (path) => byPath.has(path);
  const firstOf = (paths) => paths.map(norm).find(has);
  /** A file whose path ends with the given suffix; the match nearest to `from` wins. */
  const bySuffix = (suffix, from = '') => {
    const want = suffix.toLowerCase();
    const hits = (byName.get(p.basename(want)) ?? []).filter((x) => x.toLowerCase() === want || x.toLowerCase().endsWith('/' + want));
    const shared = (x) => { let i = 0; while (i < x.length && x[i] === from[i]) i++; return i; };
    return hits.sort((a, b) => shared(b) - shared(a))[0];
  };

  // ---- project settings that change how names are looked up
  const aliases = [];
  const workspaces = new Map();
  const goModules = [];
  for (const f of files) {
    const dir = norm(p.dirname(f.path));
    const name = p.basename(f.path);
    if (/^(tsconfig|jsconfig)[^/]*\.json$/.test(name)) {
      const opts = parseJsonc(f.text)?.compilerOptions;
      if (!opts) continue;
      const base = p.join(dir, typeof opts.baseUrl === 'string' ? opts.baseUrl : '.');
      for (const [key, targets] of Object.entries(opts.paths ?? {})) {
        if (Array.isArray(targets)) aliases.push({ dir, key, targets: targets.filter((t) => typeof t === 'string').map((t) => p.join(base, t)) });
      }
      if (opts.baseUrl) aliases.push({ dir, key: '*', targets: [p.join(base, '*')], soft: true });
    } else if (name === 'package.json') {
      const pkg = parseJsonc(f.text);
      if (typeof pkg?.name === 'string') workspaces.set(pkg.name, { dir, main: pkg.source ?? pkg.main });
    } else if (name === 'go.mod') {
      const mod = /^module\s+(\S+)/m.exec(f.text)?.[1];
      if (mod) goModules.push({ mod, dir });
    }
  }
  aliases.sort((a, b) => b.dir.length - a.dir.length || Number(!!a.soft) - Number(!!b.soft));

  const jsFile = (base) => {
    const b = norm(base);
    const swapped = b.replace(/\.(m|c)?js(x?)$/, '.$1ts$2');
    return firstOf([b, swapped, b.replace(/\.js$/, '.tsx'), ...JS_EXT.map((e) => b + e), ...JS_EXT.map((e) => `${b}/index${e}`)]);
  };
  function resolveJs(spec, from) {
    const clean = spec.replace(/[?#].*$/, '');
    const dir = p.dirname(from);
    if (clean.startsWith('.')) return { file: jsFile(p.join(dir, clean)) };
    for (const a of aliases) {
      if (a.dir !== '.' && !from.startsWith(a.dir + '/')) continue;
      const star = a.key.indexOf('*');
      const [pre, post] = star < 0 ? [a.key, ''] : [a.key.slice(0, star), a.key.slice(star + 1)];
      if (star < 0 ? clean !== a.key : !(clean.startsWith(pre) && clean.endsWith(post))) continue;
      const middle = star < 0 ? '' : clean.slice(pre.length, clean.length - post.length);
      for (const t of a.targets) {
        const file = jsFile(t.replace('*', middle));
        if (file) return { file };
      }
    }
    const short = /^(?:@|~|\$lib|src)\/(.+)/.exec(clean);
    if (short) {
      for (let d = dir; ; d = p.dirname(d)) {
        const file = jsFile(p.join(d, 'src', clean.startsWith('$lib') ? 'lib' : '', short[1])) ?? jsFile(p.join(d, short[1]));
        if (file) return { file };
        if (d === '.' || d === '/') break;
      }
      if (!clean.startsWith('src/')) return {};
    }
    const pkg = clean.startsWith('@') ? clean.split('/').slice(0, 2).join('/') : clean.split('/')[0];
    const ws = workspaces.get(pkg);
    if (ws) {
      const rest = clean.slice(pkg.length + 1);
      const file = rest ? jsFile(p.join(ws.dir, rest)) ?? jsFile(p.join(ws.dir, 'src', rest))
        : (ws.main && jsFile(p.join(ws.dir, String(ws.main)))) ?? jsFile(p.join(ws.dir, 'src/index')) ?? jsFile(p.join(ws.dir, 'index'));
      if (file) return { file };
    }
    return /^[@\w]/.test(pkg) && !clean.startsWith('node:') ? { external: pkg } : {};
  }

  const pyModule = (base, parts) => firstOf([p.join(base, ...parts) + '.py', p.join(base, ...parts, '__init__.py')]);
  function linkPython(f, add) {
    const dir = p.dirname(f.path);
    const roots = [];
    for (let d = dir; ; d = p.dirname(d)) { roots.push(d, p.join(d, 'src')); if (d === '.') break; }
    const absolute = (parts) => { for (const r of roots) { const hit = pyModule(r, parts); if (hit) return hit; } };
    for (const [, mod, names] of all(/^[ \t]*from\s+([.\w]+)\s+import\s+(\([^)]*\)|[^\n]+)/gm, f.text)) {
      const dots = /^\.*/.exec(mod)[0].length;
      const parts = mod.slice(dots).split('.').filter(Boolean);
      const base = dots ? p.join(dir, ...Array(dots - 1).fill('..')) : null;
      const find = (x) => (base === null ? absolute(x) : pyModule(base, x));
      let hit = false;
      for (const raw of names.replace(/[()]|#[^\n]*/g, '').split(',')) {
        const name = raw.trim().split(/\s+/)[0];
        const sub = /^\w+$/.test(name) && find([...parts, name]);
        if (sub) { add(sub); hit = true; }
      }
      if (!hit) { const m = parts.length ? find(parts) : base !== null && firstOf([p.join(base, '__init__.py')]); if (m) add(m); else if (!dots) add(null, parts[0]); }
    }
    for (const [, list] of all(/^[ \t]*import\s+([\w., \t]+)/gm, f.text)) {
      for (const raw of list.split(',')) {
        const parts = raw.trim().split(/\s+/)[0].split('.').filter(Boolean);
        if (!parts.length) continue;
        const m = absolute(parts);
        if (m) add(m); else add(null, parts[0]);
      }
    }
  }

  // ---- languages where files in one folder (or the whole project) see each other without imports
  const typeOwners = new Map();
  const folderSymbols = new Map();
  for (const f of files) {
    const dir = p.dirname(f.path);
    for (const s of f.symbols ?? []) {
      if (['C#', 'Swift', 'Ruby'].includes(f.language) && s.kind !== 'function') {
        const key = `${f.language}:${s.name.split('::').pop()}`;
        typeOwners.set(key, typeOwners.has(key) && typeOwners.get(key) !== f.path ? null : f.path);
      }
      if (['Go', 'Java', 'Kotlin'].includes(f.language) && !/_test\.go$/.test(f.path) && !['main', 'init'].includes(s.name)) {
        if (!folderSymbols.has(dir)) folderSymbols.set(dir, new Map());
        folderSymbols.get(dir).set(s.name, f.path);
      }
    }
  }

  const links = new Map();
  for (const f of files) {
    const out = { files: new Set(), external: new Set() };
    links.set(f.path, out);
    const add = (file, external) => {
      if (file && file !== f.path) out.files.add(file);
      else if (external) out.external.add(external);
    };
    const dir = p.dirname(f.path);
    const words = () => new Set(f.text.match(/\b[A-Za-z_]\w*\b/g) ?? []);

    if (JS_LANGS.has(f.language)) {
      const text = f.text.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '');
      const specs = [
        ...all(/\b(?:import|export)\s+(?:type\s+)?[\w$*{}\s,]*?\bfrom\s*['"]([^'"\n]+)['"]/g, text),
        ...all(/\bimport\s*['"]([^'"\n]+)['"]/g, text),
        ...all(/\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]/g, text),
      ];
      for (const [, spec] of specs) { const r = resolveJs(spec, f.path); add(r.file, r.external); }
    } else if (f.language === 'Python') linkPython(f, add);
    else if (f.language === 'Go') {
      const blocks = all(/^import\s+(?:\(([\s\S]*?)\)|(.+))/gm, f.text).map((m) => m[1] ?? m[2]).join('\n');
      for (const [, alias, spec] of all(/(?:([\w.]+)\s+)?"([^"]+)"/g, blocks)) {
        const own = goModules.find((g) => spec === g.mod || spec.startsWith(g.mod + '/'));
        if (!own) { if (spec.includes('.')) add(null, spec); continue; }
        const target = norm(p.join(own.dir, spec.slice(own.mod.length)));
        const defs = folderSymbols.get(target);
        if (!defs) continue;
        const used = all(new RegExp(`\\b${(alias ?? p.basename(spec)).replace(/\W/g, '\\$&')}\\.([A-Z]\\w*)`, 'g'), f.text).map((m) => defs.get(m[1])).filter(Boolean);
        (used.length ? used : [...new Set(defs.values())].slice(0, 1)).forEach((x) => add(x));
      }
    } else if (['Java', 'Kotlin', 'Scala'].includes(f.language)) {
      for (const [, name] of all(/^import\s+(?:static\s+)?([\w.]+)/gm, f.text)) {
        const path = name.replaceAll('.', '/');
        add(bySuffix(path + '.java', f.path) ?? bySuffix(path + '.kt', f.path), name.split('.').slice(0, 3).join('.'));
      }
    } else if (f.language === 'PHP') {
      for (const [, name] of all(/^use\s+([\w\\]+)/gm, f.text)) {
        const parts = name.split('\\');
        add(bySuffix(parts.join('/') + '.php', f.path) ?? (parts.length > 2 ? bySuffix(parts.slice(1).join('/') + '.php', f.path) : undefined), parts[0]);
      }
      for (const [, spec] of all(/\b(?:require|include)(?:_once)?\b[^;'"]*['"]([^'"]+)['"]/g, f.text)) add(firstOf([p.join(dir, './' + spec), spec.replace(/^\//, '')]));
    } else if (f.language === 'Ruby') {
      for (const [, spec] of all(/^\s*require_relative\s+['"]([^'"]+)['"]/gm, f.text)) add(firstOf([p.join(dir, spec) + '.rb', p.join(dir, spec)]));
      for (const [, spec] of all(/^\s*require\s+['"]([^'"]+)['"]/gm, f.text)) add(bySuffix(`lib/${spec}.rb`, f.path), spec.split('/')[0]);
    } else if (f.language === 'Rust') {
      const own = /^(main|lib|mod)\.rs$/.test(p.basename(f.path)) ? dir : f.path.replace(/\.rs$/, '');
      for (const [, name] of all(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm, f.text)) add(firstOf([`${own}/${name}.rs`, `${own}/${name}/mod.rs`]));
      const at = f.path.lastIndexOf('src/');
      const src = at >= 0 ? f.path.slice(0, at + 3) : dir;
      for (const [, path] of all(/\bcrate::([\w:]+)/g, f.text)) {
        const parts = path.split('::').filter(Boolean);
        for (let n = parts.length; n > 0; n--) {
          const base = `${src}/${parts.slice(0, n).join('/')}`;
          const hit = firstOf([base + '.rs', base + '/mod.rs']);
          if (hit) { add(hit); break; }
        }
      }
      for (const [, name] of all(/^\s*(?:pub\s+)?use\s+(\w+)/gm, f.text)) if (!['crate', 'self', 'super', 'std', 'core', 'alloc'].includes(name)) add(null, name);
    } else if (/^(C|C\+\+|C\/C\+\+ header|Objective-C)$/.test(f.language)) {
      for (const [, spec] of all(/^\s*#\s*(?:include|import)\s*"([^"]+)"/gm, f.text)) add(firstOf([p.join(dir, spec)]) ?? bySuffix(spec, f.path));
    } else if (f.language === 'Dart') {
      for (const [, spec] of all(/^\s*(?:import|export|part)\s+['"]([^'"]+)['"]/gm, f.text)) {
        const pkg = /^package:([^/]+)\/(.+)/.exec(spec);
        if (pkg) add(bySuffix('lib/' + pkg[2], f.path), pkg[1]); else if (!spec.startsWith('dart:')) add(firstOf([p.join(dir, spec)]));
      }
    } else if (f.language === 'HTML') {
      for (const [, spec] of all(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"'#?]+)/gi, f.text)) {
        if (!/^(https?:)?\/\//.test(spec)) add(firstOf(spec.startsWith('/') ? [p.join(dir, '.' + spec), p.join(dir, 'public', '.' + spec)] : [p.join(dir, spec)]));
      }
    } else if (f.language === 'CSS') {
      for (const [, spec] of all(/@(?:import|use|forward)\s+(?:url\()?['"]([^'"]+)['"]/g, f.text)) {
        const b = p.join(dir, spec);
        add(firstOf([b, b + '.scss', b + '.css', p.join(p.dirname(b), `_${p.basename(b)}.scss`)]));
      }
    }

    if (['Go', 'Java', 'Kotlin'].includes(f.language)) {
      const local = folderSymbols.get(dir);
      if (local?.size) for (const w of words()) if (local.has(w)) add(local.get(w));
    } else if (['C#', 'Swift', 'Ruby'].includes(f.language)) {
      for (const w of words()) add(typeOwners.get(`${f.language}:${w}`));
    }
  }
  return links;
}
