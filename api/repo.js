// The only server code on Vercel. It passes a public GitHub repository through to the browser,
// because GitHub does not let web pages download archives directly. Nothing is stored.
import { parseGitHubUrl } from '../public/github.js';

const MAX_DOWNLOAD = 100_000_000;
const fail = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  // Browsers say where a request comes from. Only Unfold's own pages may use this.
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return fail(403, 'Open this from the Unfold website.');
  let target;
  try { target = parseGitHubUrl(new URL(request.url, 'http://x').searchParams.get('url')); } catch (error) { return fail(400, error.message); }
  const { owner, repo, branch } = target;
  let res;
  try {
    res = await fetch(`https://github.com/${owner}/${repo}/archive/${branch ? `refs/heads/${encodeURIComponent(branch)}` : 'HEAD'}.tar.gz`, { headers: { 'User-Agent': 'unfold' }, signal: AbortSignal.timeout(55_000) });
  } catch { return fail(502, 'Could not reach GitHub. Try again in a moment.'); }
  if (res.status === 404) return fail(404, branch ? 'GitHub could not find that repository or branch.' : 'GitHub could not find a public repository at that link. If it is private, choose its folder from your computer instead.');
  if (res.status === 429) return fail(429, 'GitHub is receiving too many requests. Try again in a few minutes.');
  if (!res.ok || !res.body) return fail(502, 'GitHub had a problem. Try again in a moment.');
  let size = 0;
  const limit = new TransformStream({ transform(chunk, out) { size += chunk.length; if (size > MAX_DOWNLOAD) out.error(new Error('Repository too large')); else out.enqueue(chunk); } });
  return new Response(res.body.pipeThrough(limit), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
