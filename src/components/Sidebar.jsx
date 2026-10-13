import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { trackCounts } from '../util.js';

function Section({ id, icon, title, count, collapsed, toggle, action, children }) {
  return (
    <section className={`side-section ${collapsed ? '' : 'open'}`}>
      <div className="side-head" onClick={() => toggle(id)}>
        <Icon name="chevron" size={12} className={collapsed ? '' : 'rot90'} />
        <Icon name={icon} size={14} />
        <span className="side-title">{title}</span>
        {action && (
          <button className="icon-btn tiny side-action" title={action.title} onClick={(e) => { e.stopPropagation(); action.onClick(e); }}>
            <Icon name="plus" size={13} />
          </button>
        )}
        <span className="count">{count}</span>
      </div>
      {!collapsed && <div className="side-items">{children}</div>}
    </section>
  );
}

// The left panel collapses to an icon strip while a file is open.
function Rail({ refs, stashes, onExpand }) {
  const items = [
    ['laptop', 'Local', refs.local.length],
    ['cloud', 'Remote', refs.remotes.length],
    ['tag', 'Tags', refs.tags.length],
    ['stash', 'Stashes', stashes?.length ?? 0],
  ];
  return (
    <aside className="sidebar rail">
      <button className="rail-btn expand" title="Show the left panel" onClick={onExpand}><Icon name="chevron" size={14} /></button>
      {items.map(([icon, title, count]) => (
        <button key={title} className="rail-btn" title={title} onClick={onExpand}>
          <Icon name={icon} size={16} />
          <span>{count}</span>
        </button>
      ))}
    </aside>
  );
}

// The eye on a branch row hides it from the graph; soloed branches are the
// only ones the graph shows.
function ViewToggle({ refname, current, refView, act }) {
  const hidden = refView.hide.includes(refname);
  const soloed = refView.solo.includes(refname);
  const dimmed = hidden || (refView.solo.length > 0 && !soloed && !current);
  return (
    <span className={`ref-view ${hidden || soloed ? 'on' : ''}`} onClick={(e) => e.stopPropagation()}>
      {soloed ? (
        <button className="icon-btn tiny" title="Stop soloing" onClick={() => act.toggleSolo(refname)}><Icon name="solo" size={12} /></button>
      ) : (
        <button className="icon-btn tiny" title={hidden ? 'Show in graph' : current ? 'The checked-out branch is always shown' : 'Hide from graph'}
          disabled={current && !hidden} onClick={() => act.toggleHide(refname)}>
          <Icon name={dimmed ? 'eyeOff' : 'eye'} size={12} />
        </button>
      )}
    </span>
  );
}

const FLOW_KINDS = [['feature', 'Feature'], ['release', 'Release'], ['hotfix', 'Hotfix'], ['support', 'Support']];

export default function Sidebar({ refs, refView = { hide: [], solo: [] }, submodules = [], worktrees = [], lfs, gitflow, sparse, repoPath, stashes, selection, onSelectSha, onSelectStash, act, menus, compact, onExpand, onCollapse }) {
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState({ tags: true });
  const filterRef = useRef(null);
  const toggle = (id) => setCollapsed((c) => ({ ...c, [id]: !c[id] }));

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); filterRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!refs) return <aside className={`sidebar ${compact ? 'rail' : ''}`} />;
  if (compact) return <Rail refs={refs} stashes={stashes} onExpand={onExpand} />;

  const match = (s) => !q || s.toLowerCase().includes(q.toLowerCase());
  const local = refs.local.filter((b) => match(b.name));
  const remote = refs.remote.filter((b) => match(b.name));
  const tags = refs.tags.filter((t) => match(t.name));
  const stashList = (stashes ?? []).filter((s) => match(s.name));
  const viewing = local.length + remote.length + tags.length + stashList.length;
  const totalRefs = refs.local.length + refs.remote.length + refs.tags.length + (stashes?.length ?? 0);
  const ratio = (shown, all) => (q ? `${shown}/${all}` : all);
  const selSha = selection.type === 'commit' ? selection.sha : null;
  const isDimmed = (ref, current) => !current && (refView.hide.includes(ref) || (refView.solo.length > 0 && !refView.solo.includes(ref)));

  return (
    <aside className="sidebar">
      <div className="side-top">
        <div className="viewing">
          <button className="icon-btn tiny collapse-btn" title="Collapse the left panel" onClick={onCollapse}><Icon name="chevron" size={13} className="rot180" /></button>
          Viewing <span>{viewing}/{totalRefs}</span>
          {(refView.hide.length > 0 || refView.solo.length > 0) && (
            <button className="link small show-all" onClick={act.showAllRefs}>
              {refView.solo.length ? `${refView.solo.length} soloed` : `${refView.hide.length} hidden`} · Show all
            </button>
          )}
        </div>
        <div className="side-filter">
          <input ref={filterRef} placeholder="Filter (Ctrl + Alt + f)" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
          <Icon name="search" size={13} />
        </div>
      </div>
      <div className="side-scroll">
        <Section id="local" icon="laptop" title="Local" count={ratio(local.length, refs.local.length)} collapsed={collapsed.local} toggle={toggle}>
          {local.map((b) => {
            const t = trackCounts(b.track);
            return (
              <div
                key={b.name}
                className={`side-item ${b.current ? 'current' : ''} ${selSha === b.sha ? 'selected' : ''} ${isDimmed(`refs/heads/${b.name}`, b.current) ? 'dimmed' : ''}`}
                title={b.upstream ? `${b.name} → ${b.upstream}` : b.name}
                onClick={() => onSelectSha(b.sha)}
                onDoubleClick={() => !b.current && act.checkout(b.name, true)}
                onContextMenu={(e) => menus.local(e, b)}
              >
                <span className="item-check">{b.current ? <Icon name="check" size={12} /> : <Icon name="branch" size={12} />}</span>
                <span className="item-name">{b.name}</span>
                {t.gone && <span className="track muted">gone</span>}
                {t.ahead > 0 && <span className="track">{t.ahead}<Icon name="push" size={11} /></span>}
                {t.behind > 0 && <span className="track">{t.behind}<Icon name="pull" size={11} /></span>}
                <ViewToggle refname={`refs/heads/${b.name}`} current={b.current} refView={refView} act={act} />
              </div>
            );
          })}
        </Section>

        <Section id="remote" icon="cloud" title="Remote" count={refs.remotes.length} collapsed={collapsed.remote} toggle={toggle}
          action={{ title: 'Add remote', onClick: act.addRemote }}>
          {refs.remotes.map((r) => {
            const branches = remote.filter((b) => b.remote === r.name);
            const key = `remote:${r.name}`;
            return (
              <div key={r.name}>
                <div className="side-item group" title={r.url} onClick={() => toggle(key)} onContextMenu={(e) => menus.remote(e, r)}>
                  <Icon name="chevron" size={11} className={collapsed[key] ? '' : 'rot90'} />
                  <span className="remote-avatar">{r.name[0]?.toUpperCase()}</span>
                  <span className="item-name">{r.name}</span>
                </div>
                {!collapsed[key] && branches.map((b) => (
                  <div
                    key={b.name}
                    className={`side-item nested ${selSha === b.sha ? 'selected' : ''} ${isDimmed(`refs/remotes/${b.name}`, false) ? 'dimmed' : ''}`}
                    onClick={() => onSelectSha(b.sha)}
                    onDoubleClick={() => act.checkoutRemote(b, true)}
                    onContextMenu={(e) => menus.remoteBranch(e, b)}
                  >
                    <span className="item-name">{b.branch}</span>
                    <ViewToggle refname={`refs/remotes/${b.name}`} current={false} refView={refView} act={act} />
                  </div>
                ))}
              </div>
            );
          })}
          {refs.remotes.length === 0 && <div className="side-empty">No remotes. Use + to add one.</div>}
        </Section>

        <Section id="tags" icon="tag" title="Tags" count={ratio(tags.length, refs.tags.length)} collapsed={collapsed.tags} toggle={toggle}>
          {tags.map((t) => (
            <div key={t.name} className={`side-item ${selSha === t.sha ? 'selected' : ''}`}
              onClick={() => onSelectSha(t.sha)} onContextMenu={(e) => menus.tag(e, t)}>
              <span className="item-check" />
              <span className="item-name">{t.name}</span>
            </div>
          ))}
        </Section>

        {gitflow?.initialized && (
          <Section id="gitflow" icon="branch" title="Gitflow" collapsed={collapsed.gitflow} toggle={toggle}
            count={refs.local.filter((b) => FLOW_KINDS.some(([k]) => b.name.startsWith(gitflow.prefix[k]))).length}
            action={{ title: 'Start a feature, release or hotfix', onClick: (e) => menus.gitflow(e) }}>
            {FLOW_KINDS.map(([kind, Kind]) => {
              const prefix = gitflow.prefix[kind];
              const branches = local.filter((b) => b.name.startsWith(prefix) && b.name.length > prefix.length);
              const key = `gitflow:${kind}`;
              return (
                <div key={kind}>
                  <div className="side-item group" onClick={() => toggle(key)}>
                    <Icon name="chevron" size={11} className={collapsed[key] ? '' : 'rot90'} />
                    <span className="item-name">{Kind}</span>
                    <span className="track muted">{branches.length}</span>
                    <button className="icon-btn tiny" title={`Start ${Kind}`} onClick={(e) => { e.stopPropagation(); act.gitflowStart(kind); }}><Icon name="plus" size={12} /></button>
                  </div>
                  {!collapsed[key] && branches.map((b) => (
                    <div key={b.name} className={`side-item nested ${b.current ? 'current' : ''} ${selSha === b.sha ? 'selected' : ''}`} title={b.name}
                      onClick={() => onSelectSha(b.sha)} onDoubleClick={() => !b.current && act.checkout(b.name, true)}
                      onContextMenu={(e) => menus.local(e, b)}>
                      <span className="item-name">{b.current && <Icon name="check" size={11} />} {b.name.slice(prefix.length)}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </Section>
        )}
        {worktrees.length > 1 && (
          <Section id="worktrees" icon="folder" title="Worktrees" count={worktrees.length} collapsed={collapsed.worktrees} toggle={toggle}>
            {worktrees.map((w) => (
              <div key={w.path} className={`side-item ${w.path === repoPath ? 'current' : ''}`} title={w.path}
                onDoubleClick={() => w.path !== repoPath && act.openWorktree(w.path)} onContextMenu={(e) => menus.worktree(e, w)}>
                <span className="item-check">{w.path === repoPath ? <Icon name="check" size={12} /> : <Icon name="folder" size={12} />}</span>
                <span className="item-name">{w.branch ?? (w.detached ? `detached ${w.sha?.slice(0, 7)}` : w.path)}</span>
                <span className="track muted">{w.main ? 'main' : w.path.split('/').pop()}{w.locked ? ' · locked' : ''}</span>
              </div>
            ))}
          </Section>
        )}
        {submodules.length > 0 && (
          <Section id="submodules" icon="file" title="Submodules" count={submodules.length} collapsed={collapsed.submodules} toggle={toggle}>
            {submodules.map((m) => (
              <div key={m.path} className="side-item" title={`${m.path} @ ${m.sha.slice(0, 7)}`}
                onDoubleClick={() => m.state !== 'uninitialized' && act.openSubmodule(m.path)} onContextMenu={(e) => menus.submodule(e, m)}>
                <span className="item-check" />
                <span className="item-name">{m.path}</span>
                {m.state !== 'ok' && <span className={`track ${m.state === 'conflict' ? 'warn' : 'muted'}`}>{{ uninitialized: 'not initialized', changed: 'changed', conflict: 'conflict' }[m.state]}</span>}
              </div>
            ))}
          </Section>
        )}
        {sparse?.enabled && (
          <Section id="sparse" icon="folder" title={sparse.cone ? 'Sparse Checkout' : 'Sparse Checkout (patterns)'} count={sparse.paths.length} collapsed={collapsed.sparse} toggle={toggle}
            action={{ title: 'Edit sparse checkout paths', onClick: act.sparseEdit }}>
            {sparse.paths.length === 0 && <div className="side-empty" onContextMenu={(e) => menus.sparse(e)}>Top-level files only</div>}
            {sparse.paths.map((p) => (
              <div key={p} className="side-item" title={sparse.cone ? `${p}/ is checked out` : `Pattern: ${p}`} onContextMenu={(e) => menus.sparse(e)} onDoubleClick={act.sparseEdit}>
                <span className="item-check"><Icon name={sparse.cone ? 'folder' : 'file'} size={12} /></span>
                <span className="item-name mono">{sparse.cone ? `${p}/` : p}</span>
              </div>
            ))}
          </Section>
        )}
        {lfs?.patterns.length > 0 && (
          <Section id="lfs" icon="cloud" title="LFS" count={lfs.patterns.length} collapsed={collapsed.lfs} toggle={toggle}>
            {!lfs.installed && <div className="side-empty warn-text" title="Install git-lfs to download LFS files">git-lfs is not installed; LFS files are pointers</div>}
            {lfs.patterns.map((p) => (
              <div key={p} className="side-item" title={`${p} is stored in Git LFS`} onContextMenu={(e) => menus.lfsPattern(e, p)}>
                <span className="item-check" />
                <span className="item-name mono">{p}</span>
              </div>
            ))}
          </Section>
        )}
        <Section id="stashes" icon="stash" title="Stashes" count={stashes?.length ?? 0} collapsed={collapsed.stashes} toggle={toggle}>
          {stashList.map((s) => (
            <div key={s.ref}
              className={`side-item ${selection.type === 'stash' && selection.ref === s.ref ? 'selected' : ''}`}
              title={[s.name, s.body].filter(Boolean).join('\n\n')} onClick={() => onSelectStash(s)} onContextMenu={(e) => menus.stash(e, s)}>
              <span className="item-check" />
              <span className="item-name">{s.name}</span>
            </div>
          ))}
        </Section>
      </div>
    </aside>
  );
}
