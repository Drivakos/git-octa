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
          <button className="icon-btn tiny side-action" title={action.title} onClick={(e) => { e.stopPropagation(); action.onClick(); }}>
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

export default function Sidebar({ refs, stashes, selection, onSelectSha, onSelectStash, act, menus, compact, onExpand, onCollapse }) {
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
  const stashList = (stashes ?? []).filter((s) => match(s.message));
  const viewing = local.length + remote.length + tags.length + stashList.length;
  const totalRefs = refs.local.length + refs.remote.length + refs.tags.length + (stashes?.length ?? 0);
  const ratio = (shown, all) => (q ? `${shown}/${all}` : all);
  const selSha = selection.type === 'commit' ? selection.sha : null;

  return (
    <aside className="sidebar">
      <div className="side-top">
        <div className="viewing">
          <button className="icon-btn tiny collapse-btn" title="Collapse the left panel" onClick={onCollapse}><Icon name="chevron" size={13} className="rot180" /></button>
          Viewing <span>{viewing}/{totalRefs}</span>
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
                className={`side-item ${b.current ? 'current' : ''} ${selSha === b.sha ? 'selected' : ''}`}
                title={b.upstream ? `${b.name} → ${b.upstream}` : b.name}
                onClick={() => onSelectSha(b.sha)}
                onDoubleClick={() => !b.current && act.checkout(b.name)}
                onContextMenu={(e) => menus.local(e, b)}
              >
                <span className="item-check">{b.current ? <Icon name="check" size={12} /> : <Icon name="branch" size={12} />}</span>
                <span className="item-name">{b.name}</span>
                {t.gone && <span className="track muted">gone</span>}
                {t.ahead > 0 && <span className="track">{t.ahead}<Icon name="push" size={11} /></span>}
                {t.behind > 0 && <span className="track">{t.behind}<Icon name="pull" size={11} /></span>}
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
                    className={`side-item nested ${selSha === b.sha ? 'selected' : ''}`}
                    onClick={() => onSelectSha(b.sha)}
                    onDoubleClick={() => act.checkoutRemote(b)}
                    onContextMenu={(e) => menus.remoteBranch(e, b)}
                  >
                    <span className="item-name">{b.branch}</span>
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

        <Section id="stashes" icon="stash" title="Stashes" count={stashes?.length ?? 0} collapsed={collapsed.stashes} toggle={toggle}>
          {stashList.map((s) => (
            <div key={s.ref}
              className={`side-item ${selection.type === 'stash' && selection.ref === s.ref ? 'selected' : ''}`}
              title={s.message} onClick={() => onSelectStash(s)} onContextMenu={(e) => menus.stash(e, s)}>
              <span className="item-check" />
              <span className="item-name">{s.message}</span>
            </div>
          ))}
        </Section>
      </div>
    </aside>
  );
}
