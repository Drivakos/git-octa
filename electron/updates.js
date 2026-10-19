// Help > Check for Updates: asks GitHub for the latest release of Git Octa
// and compares its version with this one. Only runs when the user asks, and
// sends no token: it's a public, anonymous request. Builds aren't signed, so
// there is no automatic install; the user downloads the new version.
// GITOCTA_GITHUB_API points it at another server (tests).
const activity = require('./activity');
const API = (process.env.GITOCTA_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
const REPO = 'Drivakos/git-octa';

// "v1.10.0" > "1.9.2"; a pre-release ("1.0.0-beta.1") counts as its release.
function newer(latest, current) {
  const parts = (v) =>
    String(v)
      .replace(/^v/, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => Number(n) || 0);
  const [a, b] = [parts(latest), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

// Resolves { current, latest, url, available }. Drafts and pre-releases are
// not "latest" on GitHub, so they're never offered.
async function checkForUpdates(current) {
  const res = await activity.request(`${API}/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Git-Octa' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return { current, latest: null, url: null, available: false };
  if (!res.ok) throw new Error(`GitHub answered ${res.status} ${res.statusText}`);
  const release = await res.json();
  const latest = String(release.tag_name ?? '').replace(/^v/, '');
  const url = /^https:\/\//.test(release.html_url) ? release.html_url : `https://github.com/${REPO}/releases`;
  return { current, latest, url, available: !!latest && newer(latest, current) };
}

module.exports = { checkForUpdates, newer };
