import { DEFAULT_COLUMNS } from '../Graph.jsx';
import { formatDate, LOCALES, localeName } from '../../datefmt.js';
import { MAX_TRANSPARENCY } from '../../hooks/usePreferences.js';
import { flush } from '../../storage.js';
import { Check, Row, SavedInput, box } from './shared.jsx';

// Preferences: the UI Customization page.

const DATE_FIELDS = [
  ['date', 'Date Format', 'DD/MM/YYYY'],
  ['word', 'Date word Format', 'D MMMM YYYY'],
  ['dateTime', 'Date/Time Format', 'DD/MM/YYYY @ h:mm A'],
  ['verbose', 'Long date format', 'D MMMM YYYY h:mm A'],
];

// The window is only see-through when it was created so (electron/window.js):
// turning transparency on or off takes a relaunch, changing its amount doesn't.
function Transparency({ ui }) {
  const needsRelaunch = ui.transparency > 0 !== !!window.octa.transparentWindow;
  const relaunch = async () => {
    await flush();
    window.octa.relaunch();
  };
  return (
    <Row
      label="Background transparency"
      help="Lets the desktop show through the window's background, like a terminal. Text, menus and dialogs stay solid. On Linux this needs a desktop with compositing."
    >
      <div className="input-row range-row">
        <input
          type="range"
          min={0}
          max={MAX_TRANSPARENCY}
          step={5}
          value={ui.transparency}
          onChange={(e) => ui.setTransparency(Number(e.target.value))}
          aria-label="Background transparency"
          data-test="transparency"
        />
        <span className="range-value" data-test="transparency-value">
          {ui.transparency}%
        </span>
        {needsRelaunch && (
          <button className="btn-outline" onClick={relaunch} data-test="transparency-relaunch">
            Relaunch to apply
          </button>
        )}
      </div>
    </Row>
  );
}

export function Ui({ ui }) {
  const now = Date.now() / 1000;
  const cols = { ...DEFAULT_COLUMNS, ...ui.columns };
  const setCol = (key, value) => ui.setColumns((c) => ({ ...c, [key]: value }));
  return (
    <>
      <Row label="Theme">
        <select value={ui.theme} onChange={(e) => ui.setTheme(e.target.value)}>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">Sync with system</option>
        </select>
      </Row>
      <Row label="Logo">
        <select
          value={ui.logo === 'dark' || ui.logo === 'light' ? ui.logo : 'theme'}
          onChange={(e) => ui.setLogo(e.target.value)}
          data-test="logo"
        >
          <option value="theme">Match theme</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </Row>
      <Row label="Where notifications appear">
        <select
          value={ui.toastPosition}
          onChange={(e) => ui.setToastPosition(e.target.value)}
          data-test="toast-position"
        >
          <option value="top-left">Top Left</option>
          <option value="top-right">Top Right</option>
          <option value="bottom-left">Bottom Left</option>
          <option value="bottom-right">Bottom Right</option>
        </select>
      </Row>
      <h3 className="pref-sub ruled">Date/Time</h3>
      <p className="pref-intro">
        Formats use tokens like <code>DD</code> day, <code>MM</code> / <code>MMMM</code> month, <code>YYYY</code> year,{' '}
        <code>h</code> / <code>HH</code> hour, <code>mm</code> minutes and <code>A</code> AM/PM; put other text in
        [brackets]. Leave a format empty for the locale&apos;s own style.
      </p>
      <Row label="Date/Time Locale">
        <select
          value={ui.dateFormats.locale}
          onChange={(e) => ui.setDateFormats({ locale: e.target.value })}
          data-test="date-locale"
        >
          <option value="">System [system]</option>
          {LOCALES.map((l) => {
            let sample = '';
            try {
              sample = new Intl.DateTimeFormat(l, { dateStyle: 'long' }).format(now * 1000);
            } catch {
              /* unsupported */
            }
            return <option key={l} value={l}>{`${localeName(l)} [${l.toLowerCase()}]: ${sample}`}</option>;
          })}
        </select>
      </Row>
      {DATE_FIELDS.map(([key, label, placeholder]) => (
        <Row key={key} label={label}>
          <div className="input-row date-row">
            <SavedInput
              value={ui.dateFormats[key]}
              placeholder={placeholder}
              spellCheck={false}
              data-test={`date-${key}`}
              onSave={(v) => ui.setDateFormats({ [key]: v.trim() })}
            />
            <span className="date-preview" data-test={`date-${key}-preview`}>
              {formatDate(now, key)}
            </span>
          </div>
        </Row>
      ))}
      <hr className="pref-rule" />
      <Row label="Text under toolbar icons">{box(ui.toolbarLabels, ui.setToolbarLabels, 'toolbar-labels')}</Row>
      <Row label="Spell-check commit messages">{box(ui.spellcheck, ui.setSpellcheck)}</Row>
      <Row label="Display author initials instead of avatars">
        {box(ui.initialsOnly, ui.setInitialsOnly, 'initials-only')}
      </Row>
      <Row
        label="Avatars"
        help="GitHub: in repositories with a github.com remote, loads each author's picture from GitHub by email. Gravatar: sends a SHA-256 hash of each author's email to gravatar.com."
      >
        <Check checked={ui.githubAvatars} onChange={ui.setGithubAvatars}>
          Show GitHub profile pictures
        </Check>
        <Check checked={ui.gravatar} onChange={ui.toggleGravatar}>
          Show Gravatar profile pictures
        </Check>
      </Row>
      <Row
        label="Branches shown in the graph"
        help="Auto-Focus Branches shows the checked-out branch, its upstream and the branch it is based on (its pull request's target, the branch it was created from, or the default branch), and follows you as you switch branches."
      >
        <select
          value={ui.autoFocusBranches ? 'auto' : 'all'}
          onChange={(e) => ui.setAutoFocusBranches(e.target.value === 'auto')}
          data-test="branch-visibility"
        >
          <option value="all">All</option>
          <option value="auto">Auto-Focus Branches</option>
        </select>
      </Row>
      <Row label="Refs column">{box(cols.refs, (v) => setCol('refs', v), 'col-refs')}</Row>
      <Row label="Author column">{box(cols.author, (v) => setCol('author', v))}</Row>
      <Row label="Date column">{box(cols.date, (v) => setCol('date', v), 'col-date')}</Row>
      <Row label="Message column">{box(cols.message, (v) => setCol('message', v))}</Row>
      <Row label="Description under the message">
        <select value={cols.desc} onChange={(e) => setCol('desc', e.target.value)} data-test="col-desc">
          <option value="always">Always</option>
          <option value="hover">On hover</option>
          <option value="never">Never</option>
        </select>
      </Row>
      <Row label="SHA column">{box(cols.sha, (v) => setCol('sha', v))}</Row>
      <Row label="Changes column" help="Files changed and lines added / deleted by each commit.">
        {box(cols.changes, (v) => setCol('changes', v), 'col-changes')}
      </Row>
      <Row label="Graph lines column">{box(cols.graph, (v) => setCol('graph', v))}</Row>
      <Row label="Slim graph column">
        {box(cols.compactGraph, (v) => setCol('compactGraph', v), 'col-compact-graph')}
      </Row>
      <Row label="Dim other branches while hovering a branch label">
        {box(ui.graphHover.highlightRows, (v) => ui.setGraphHover({ highlightRows: v }), 'highlight-rows')}
      </Row>
      <Row label="Faded label for the branch of a hovered or selected commit">
        {box(ui.graphHover.fadedRefs, (v) => ui.setGraphHover({ fadedRefs: v }), 'faded-refs')}
      </Row>
      <Row label="Show the left panel">{box(!ui.sidebarCollapsed, (v) => ui.setSidebarCollapsed(!v))}</Row>
      {window.octa.canBeTransparent && <Transparency ui={ui} />}
      <Row label="Zoom">
        <select value={ui.zoom} onChange={(e) => ui.setZoom(Number(e.target.value))}>
          {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5].map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </Row>
    </>
  );
}
