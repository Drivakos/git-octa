// GitHub profile pictures for commit authors and co-authors, found from
// their email addresses:
// - GitHub noreply emails ("123+user@users.noreply.github.com") map straight
//   to the account's avatar.
// - Other emails, when the repository has a github.com remote: GitHub's
//   avatars.githubusercontent.com/u/e?email= serves the picture of the account
//   that email belongs to (an identicon when there is none). No API request,
//   so no token and no rate limit.
const git = require('./git');
const hosting = require('./hosting');

const NOREPLY = /^(?:(\d+)\+)?([a-z\d][a-z\d-]{0,38})@users\.noreply\.github\.com$/i;
const SIZE = 80;
const slugs = new Map(); // repo -> 'owner/name' | null

async function repoSlug(repo) {
  if (!slugs.has(repo)) {
    // Not kept when git fails, so the next lookup asks again.
    const remotes = await git.ops.remotes(repo).catch(() => null);
    if (!remotes) return null;
    slugs.set(repo, remotes.map((r) => hosting.slugOf(r.url)).find(Boolean) ?? null);
  }
  return slugs.get(repo);
}

async function lookup(repo, rawEmail) {
  const email = String(rawEmail ?? '')
    .trim()
    .toLowerCase();
  if (!email) return null;
  const m = NOREPLY.exec(email);
  if (m)
    return m[1]
      ? `https://avatars.githubusercontent.com/u/${m[1]}?s=${SIZE}`
      : `https://avatars.githubusercontent.com/${m[2]}?s=${SIZE}`;
  if (!repo || !(await repoSlug(repo))) return null;
  return `https://avatars.githubusercontent.com/u/e?email=${encodeURIComponent(email)}&s=${SIZE}`;
}

module.exports = { lookup };
