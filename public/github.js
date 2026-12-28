// Reads a GitHub link. Used by the browser, the local server and the Vercel function.
export class UserError extends Error {}

export function parseGitHubUrl(input) {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/tree\/([^/?#]+))?(?:[/?#].*)?$/.exec(String(input ?? '').trim());
  if (!m || /^\.+$/.test(m[2])) throw new UserError('That does not look like a GitHub link. It should look like https://github.com/owner/project.');
  let branch = null;
  try { branch = m[3] ? decodeURIComponent(m[3]) : null; } catch { branch = '?'; }
  if (branch && !/^[\w][\w.\-+]*$/.test(branch)) throw new UserError('That branch name is not supported. Try the link to the main page of the repository.');
  return { owner: m[1], repo: m[2], branch };
}
