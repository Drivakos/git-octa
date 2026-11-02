import Icon from '../icons.jsx';
import { REDO_KEYS, keyLabel } from '../keys.js';
import { short } from '../util.js';
import { Bar, Shape } from './Loading.jsx';

function Tool({ icon, label, onClick, disabled, badge, caret, onCaret, title, caretDisabled = disabled }) {
  return (
    <div className={`tool ${disabled ? 'disabled' : ''}`}>
      <span className="tool-label">{label}</span>
      <span className="tool-row">
        <button
          className="tool-btn"
          onClick={onClick}
          disabled={disabled}
          title={title ?? label}
          aria-label={badge > 0 ? `${label} (${badge})` : label}
        >
          <Icon name={icon} size={19} />
          {badge > 0 && (
            // Keyed on the count, so React replaces it and the roll replays
            // every time the number changes.
            <span className="badge" key={badge}>
              <span className="badge-roll">{badge}</span>
            </span>
          )}
        </button>
        {caret && (
          <button className="tool-caret" onClick={onCaret} disabled={caretDisabled} title={`${label} options`}>
            <Icon name="caret" size={12} />
          </button>
        )}
      </span>
    </div>
  );
}

export default function Toolbar({
  repo,
  status,
  stashes,
  busy,
  history,
  act,
  onRepoMenu,
  onBranchPicker,
  onPullMenu,
  onSearch,
  searchOpen,
  showLabels = true,
  children,
}) {
  const dirty = status && (status.staged.length || status.unstaged.length || status.untracked.length);
  const head = status?.branch ?? (status?.oid ? `HEAD ${short(status.oid)}` : 'no commits');
  const off = !!busy;
  // Push and Pull are disabled on a detached HEAD (the pull menu's
  // Fetch All still works).
  const detached = !!status?.oid && !status.branch;
  return (
    <header className={`toolbar ${showLabels ? '' : 'no-labels'}`}>
      <div className="tb-left">
        <button className="tb-picker" onClick={onRepoMenu} title={repo.path}>
          <span className="tb-small">repository</span>
          <span className="tb-big">
            <span className="tb-name">{repo.name}</span>
            <Icon name="caret" size={12} />
          </span>
        </button>
        <Icon name="chevron" size={14} className="tb-sep-chev" />
        <button className="tb-picker" onClick={onBranchPicker} disabled={!status} title={status ? head : undefined}>
          <span className="tb-small">branch</span>
          {status ? (
            <span className="tb-big">
              <span className="tb-name">{head}</span>
              <Icon name="caret" size={12} />
            </span>
          ) : (
            <Shape className="tb-big" label="Loading the branch">
              <Bar w={56} h={14} />
              <Icon name="caret" size={12} />
            </Shape>
          )}
        </button>
        {/* Conflict Warnings sits right after the branch */}
        {children}
      </div>
      <div className="tb-center">
        <Tool
          icon="undo"
          label="Undo"
          onClick={act.undo}
          disabled={off || !history.undo}
          title={history.undo ? `Undo ${history.undo} (${keyLabel('Ctrl+Z')})` : 'Nothing to undo'}
        />
        <Tool
          icon="redo"
          label="Redo"
          onClick={act.redo}
          disabled={off || !history.redo}
          title={history.redo ? `Redo ${history.redo} (${keyLabel(REDO_KEYS)})` : 'Nothing to redo'}
        />
        <span className="tool-gap" />
        <Tool
          icon="pull"
          label="Pull"
          onClick={() => act.pull()}
          disabled={off || detached}
          caretDisabled={off}
          badge={status?.behind}
          caret
          onCaret={onPullMenu}
          title={detached ? 'Pull is not available when in a detached HEAD state' : undefined}
        />
        <Tool
          icon="push"
          label="Push"
          onClick={act.push}
          disabled={off || !status?.branch}
          badge={status?.ahead}
          title={detached ? 'Cannot push from a detached HEAD' : undefined}
        />
        <Tool icon="branch" label="Branch" onClick={() => act.createBranch()} disabled={off || !status?.oid} />
        <Tool icon="stash" label="Stash" onClick={act.stash} disabled={off || !dirty} />
        <Tool icon="pop" label="Pop" onClick={act.pop} disabled={off || !stashes?.length} />
        <span className="tool-divider" />
        <Tool icon="terminal" label="Terminal" onClick={act.terminal} />
      </div>
      <div className="tb-right">
        <div className={`tool ${searchOpen ? 'on' : ''}`}>
          <span className="tool-label">Search</span>
          <span className="tool-row">
            <button
              className="tool-btn"
              onClick={onSearch}
              title={keyLabel('Search commits (Ctrl+F)')}
              aria-label="Search"
              aria-pressed={!!searchOpen}
            >
              <Icon name="search" size={19} />
            </button>
          </span>
        </div>
      </div>
    </header>
  );
}
