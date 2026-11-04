import { createContext, useContext, useEffect, useState } from 'react';
import { githubAvatar } from '../api.js';
import { hue, initials } from '../util.js';

// Author photos, tried in order:
// - GitHub (on by default): noreply emails need no request; other emails are
//   looked up through the repository's github.com remote (main process).
// - Gravatar (opt-in): sends a hash of each author's email to gravatar.com.
// Otherwise authors get coloured initials.
// `initials`: Preferences > UI Customization, initials instead of photos.
export const AvatarContext = createContext({ github: false, gravatar: false, initials: false, repo: null });

// `${source}\0${repo}\0${email}` -> { promise: Promise<string | null>, failedAt }
// A lookup that found nothing (a network error, GitHub refusing a burst) is
// tried again once it is RETRY_MS old, the next time the picture is drawn.
const cache = new Map();
const RETRY_MS = 30_000;

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const loads = (url) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(url);
    img.onerror = () => resolve(null);
    img.src = url;
  });

const sources = {
  github: (key, repo) => githubAvatar(repo, key).then((url) => url && loads(url)),
  gravatar: (key) => sha256(key).then((hash) => loads(`https://www.gravatar.com/avatar/${hash}?s=80&d=404`)),
};

function lookup(source, email, repo) {
  const key = (email ?? '').trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  const id = `${source}\0${source === 'github' ? (repo ?? '') : ''}\0${key}`;
  const hit = cache.get(id);
  if (hit && !(hit.failedAt && Date.now() - hit.failedAt > RETRY_MS)) return hit.promise;
  const entry = { failedAt: 0 };
  entry.promise = sources[source](key, repo)
    .catch(() => null)
    .then((url) => {
      if (!url) entry.failedAt = Date.now();
      return url;
    });
  cache.set(id, entry);
  return entry.promise;
}

export function useAvatarUrl(email) {
  const { github: gh, gravatar: gr, initials: off, repo } = useContext(AvatarContext);
  const github = gh && !off;
  const gravatar = gr && !off;
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    (async () => {
      for (const source of [github && 'github', gravatar && 'gravatar'].filter(Boolean)) {
        const u = await lookup(source, email, repo);
        if (!live) return;
        if (u) {
          setUrl(u);
          return;
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [email, github, gravatar, repo]);
  return url;
}

export default function Avatar({ email, name, big, size, title }) {
  const url = useAvatarUrl(email);
  const cls = `avatar ${big ? 'big' : ''} ${size ? `s${size}` : ''}`;
  if (url) return <img className={cls} src={url} alt="" title={title} />;
  return (
    <span className={cls} title={title} style={{ background: `hsl(${hue(email)} 40% 32%)` }}>
      {initials(name)}
    </span>
  );
}

// Graph node: photo clipped to a circle, or initials.
export function SvgAvatar({ id, email, name, cx, cy, r, ring }) {
  const url = useAvatarUrl(email);
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={`hsl(${hue(email)} 40% 32%)`} stroke={ring} strokeWidth="2.5" />
      {url ? (
        <>
          <clipPath id={`av-${id}`}>
            <circle cx={cx} cy={cy} r={r - 1.5} />
          </clipPath>
          <image href={url} x={cx - r} y={cy - r} width={r * 2} height={r * 2} clipPath={`url(#av-${id})`} />
        </>
      ) : (
        <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff">
          {initials(name)}
        </text>
      )}
    </g>
  );
}
