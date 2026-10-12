import { createContext, useContext, useEffect, useState } from 'react';
import { hue, initials } from '../util.js';

// Gravatar photos are opt-in (Settings): fetching them sends a hash of each
// author's email to gravatar.com. Otherwise authors get coloured initials.
export const GravatarContext = createContext(false);

const cache = new Map(); // email -> Promise<string | null>

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function lookup(email) {
  const key = (email ?? '').trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  if (!cache.has(key)) {
    cache.set(key, sha256(key).then((hash) => new Promise((resolve) => {
      const url = `https://www.gravatar.com/avatar/${hash}?s=80&d=404`;
      const img = new Image();
      img.onload = () => resolve(url);
      img.onerror = () => resolve(null);
      img.src = url;
    })).catch(() => null));
  }
  return cache.get(key);
}

export function useAvatarUrl(email) {
  const enabled = useContext(GravatarContext);
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!enabled) { setUrl(null); return undefined; }
    let live = true;
    lookup(email).then((u) => live && setUrl(u));
    return () => { live = false; };
  }, [email, enabled]);
  return url;
}

export default function Avatar({ email, name, big }) {
  const url = useAvatarUrl(email);
  if (url) return <img className={`avatar ${big ? 'big' : ''}`} src={url} alt="" />;
  return (
    <span className={`avatar ${big ? 'big' : ''}`} style={{ background: `hsl(${hue(email)} 40% 32%)` }}>{initials(name)}</span>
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
          <clipPath id={`av-${id}`}><circle cx={cx} cy={cy} r={r - 1.5} /></clipPath>
          <image href={url} x={cx - r} y={cy - r} width={r * 2} height={r * 2} clipPath={`url(#av-${id})`} />
        </>
      ) : (
        <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff">{initials(name)}</text>
      )}
    </g>
  );
}
