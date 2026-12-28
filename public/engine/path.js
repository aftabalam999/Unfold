// The few path helpers the engine needs. Written here so the same code runs in Node and in a browser.
export function normalize(path) {
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop(); else out.push(part);
  }
  return (path.startsWith('/') ? '/' : '') + out.join('/') || '.';
}
export const join = (...parts) => normalize(parts.filter(Boolean).join('/') || '.');
export const basename = (path) => path.slice(path.lastIndexOf('/') + 1);
export function dirname(path) {
  const at = path.lastIndexOf('/');
  return at < 0 ? '.' : at === 0 ? '/' : path.slice(0, at);
}
export function extname(path) {
  const name = basename(path);
  const at = name.lastIndexOf('.');
  return at > 0 ? name.slice(at) : '';
}
