// The art an empty state shows above its line of text, drawn from the same
// icon paths the rest of the app uses (icons.jsx) so the glyphs stay the
// app's own. The motion vocabulary lives in styles/motion.css: a draw-on, a
// spring pop, and three easings shared by every animation here.
//
// These mark a state the app is in -- nothing here, a conflict ahead, an
// update waiting, something that failed. They are not loading indicators: a
// section waiting for data shows a skeleton of itself, Dots marks work in the
// background and Spinner the button you just pressed (Loading.jsx).

import { PATHS } from '../icons.jsx';

// icons.jsx's `warning` with the exclamation mark split off, so the outline
// can draw itself and the mark can arrive after it.
const WARN_TRI = PATHS.warning.replace(/M12 9v4M12 17h\.01$/, '').trim();

// Every glyph sits on the icon set's 24-unit grid and renders at 48px. The
// icon paths fill that grid by different amounts -- the magnifier is 18 units
// tall, the folder 15 -- so each glyph is scaled to a common optical height
// (--oa-scale in motion.css). They never share a screen, but they should
// still read as one hand. The art repeats what the line under it already
// says, so it stays out of the accessibility tree, the same as icons.jsx.
function Art({ className, children }) {
  return (
    <svg
      className={`oa ${className}`}
      width="48"
      height="48"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <g className="oa-fit">{children}</g>
    </svg>
  );
}

// No repositories yet: the folder draws itself, then a plus lands inside it.
export function NoRepos() {
  return (
    <Art className="oa-folder">
      <path className="frame oa-draw" d={PATHS.folder} pathLength="100" />
      <path className="mark" d="M12 11v5M9.5 13.5h5" stroke="var(--accent)" />
    </Art>
  );
}

// No commits yet: the branch line draws in, then the commit node lands on it
// and keeps a slow pulse, the way a new commit would arrive. A vertical line
// rather than icons.jsx's horizontal `commit`, to read as the graph it sits
// in.
export function NoCommits() {
  return (
    <Art className="oa-commit">
      <path className="lead oa-draw" d="M12 3v5M12 16v5" pathLength="100" />
      <circle className="pulse" cx="12" cy="12" r="4" fill="var(--accent)" stroke="none" />
      <circle className="node" cx="12" cy="12" r="4" stroke="var(--accent)" />
    </Art>
  );
}

// Nothing matched a search: one sweep, then it settles and stops.
export function NoMatches() {
  return (
    <Art className="oa-find">
      <g className="lens">
        <path d={PATHS.search} />
      </g>
    </Art>
  );
}

// An empty state: the art, what has happened, then the line that says what
// to do about it. The title carries the meaning on its own, so the art can
// stay decorative and the sentence under it can be the next step.
export function Empty({ art, title, children }) {
  return (
    <div className="empty-art">
      {art}
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

// Icon-sized art that sits among the app's own icons. It keeps icons.jsx's
// 2-unit stroke at any size rather than the lighter weight the large empty
// state art uses, so it matches the icons either side of it.
function IconArt({ className, size, children }) {
  return (
    <svg
      className={`oa oa-icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

// A branch that would conflict. The triangle draws, then breathes three
// times and stops: this needs attention, not alarm.
export function ConflictMark({ size = 19 }) {
  return (
    <IconArt className="oa-conflict" size={size}>
      <path className="glow" d={PATHS.warning} fill="currentColor" stroke="none" />
      <path className="tri oa-draw" d={WARN_TRI} pathLength="100" />
      <path className="bang" d="M12 9v4M12 17h.01" />
    </IconArt>
  );
}

// An update is downloaded and waiting. The tray draws, the arrow lands in it
// three times and stays, and a dot says "when you like". The tray is muted
// against the accent the button already carries, so the glyph reads as two
// things rather than one flat shape.
export function UpdateReady({ size = 13 }) {
  return (
    <IconArt className="oa-upd" size={size}>
      <path className="arr" d="M12 3v9m0 0l-3.5-3.5M12 12l3.5-3.5" />
      <path className="tray oa-draw" d="M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3" stroke="var(--muted)" pathLength="100" />
      <circle className="dot" cx="19.5" cy="5" r="2.5" fill="currentColor" stroke="none" />
    </IconArt>
  );
}

// Something failed: a push rejected, a merge that would not apply. The
// success stamp's twin, with one shake and then stillness.
export function ErrorStamp({ size = 16 }) {
  return (
    <IconArt className="oa-err" size={size}>
      <g className="body">
        <circle className="ring oa-draw" cx="12" cy="12" r="11" pathLength="100" />
        <path className="s1 oa-draw" d="M8.5 8.5l7 7" pathLength="100" />
        <path className="s2 oa-draw" d="M15.5 8.5l-7 7" pathLength="100" />
      </g>
    </IconArt>
  );
}

// Something worked: a commit made, a push landed, a stash applied. The error
// stamp's twin -- same spring, same ring, same timing -- with a tick drawn
// where the shake would be.
//
// `calm` drops the pop and the halo and just draws the mark. A stamp that
// arrives with a message has earned its spring; one that sits in the toolbar
// for as long as the branch stays clean is a resting state, and a green flash
// every time you switch branches is a celebration nobody asked for.
export function SuccessStamp({ size = 16, calm }) {
  return (
    <IconArt className={`oa-ok${calm ? ' calm' : ''}`} size={size}>
      <circle className="halo" cx="12" cy="12" r="11" fill="currentColor" stroke="none" />
      <g className="body">
        <circle className="ring oa-draw" cx="12" cy="12" r="11" pathLength="100" />
        <path className="tick oa-draw" d="M7.5 12.4l3.2 3.2 6-6.4" pathLength="100" />
      </g>
    </IconArt>
  );
}

// Work that already reports a percentage, so it can show one instead of
// turning in place. The arc is the value, not an animation: it stays put
// under reduced motion and only the easing between readings goes away.
// `label` names it, since unlike the rest of this file it carries state the
// text beside it may not.
export function ProgressRing({ percent = 0, size = 13, label }) {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <svg
      className="oa oa-ring"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      strokeLinecap="round"
      style={{ '--p': p, '--oa-size': size }}
      role="progressbar"
      aria-valuenow={p}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <circle className="track" cx="20" cy="20" r="15.9" stroke="currentColor" pathLength="100" />
      <circle className="fill" cx="20" cy="20" r="15.9" stroke="var(--accent)" pathLength="100" />
    </svg>
  );
}
