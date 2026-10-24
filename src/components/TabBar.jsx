import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { keyLabel } from '../keys.js';
import { rowKeys } from '../a11y.js';
import { GROUP_COLORS } from '../tabgroups.js';

const DRAG_TYPE = 'application/x-git-octa-tab';
const colorVar = (g) => ({ '--group-color': `var(--group-${g.color})` });

// The top of a tab group's menu: its name and color, changed as you type or pick.
export function TabGroupEditor({ group, onChange, onDone }) {
  const [title, setTitle] = useState(group.title);
  const [color, setColor] = useState(group.color);
  const input = useRef(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <div className="tab-group-editor">
      <input
        ref={input}
        value={title}
        placeholder="Name this group"
        spellCheck={false}
        data-test="tab-group-name"
        onChange={(e) => {
          setTitle(e.target.value);
          onChange({ title: e.target.value });
        }}
        onKeyDown={(e) => e.key === 'Enter' && onDone()}
      />
      <div className="tab-group-colors">
        {GROUP_COLORS.map((c) => (
          <button
            key={c}
            className={`tab-group-swatch ${c === color ? 'selected' : ''}`}
            style={{ '--group-color': `var(--group-${c})` }}
            title={c[0].toUpperCase() + c.slice(1)}
            aria-pressed={c === color}
            onClick={() => {
              setColor(c);
              onChange({ color: c });
            }}
          />
        ))}
      </div>
    </div>
  );
}

// `aliases` are repository aliases (Rename tab), by path.
// Tabs can be dragged to reorder them, into or out of a group (a tab dropped
// on another joins its group), and a group's label drags the whole group.
export default function TabBar({
  tabs,
  groups = [],
  activeId,
  onActivate,
  onClose,
  onNew,
  onOpen,
  onSettings,
  onContext,
  onGroupContext,
  onToggleGroup,
  onDropTab,
  onDropGroup,
  onDropOnGroup,
  onGroupTabs,
  onTabsList,
  aliases = {},
}) {
  // What is being dragged ({ tab } or { group }) and where it would land.
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const groupOf = (t) => groups.find((g) => g.id === t.group);
  const tabName = (t) => (t.path && aliases[t.path]) || t.name || 'New tab';

  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };
  const dragProps = (what) => ({
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(what));
      e.dataTransfer.effectAllowed = 'move';
      setDrag(what);
    },
    onDragEnd: endDrag,
  });
  const accept = (e, target) => {
    if (!drag || !e.dataTransfer.types.includes(DRAG_TYPE)) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (over?.key !== target.key || over?.zone !== target.zone) setOver(target);
    return true;
  };
  const drop = (e, fn) => {
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    fn(drag);
    endDrag();
  };
  const overClass = (key) => (over?.key === key && over.zone ? `drop-${over.zone}` : '');

  const items = [];
  tabs.forEach((t, i) => {
    const g = groupOf(t);
    if (g && tabs[i - 1]?.group !== g.id) {
      const count = tabs.filter((x) => x.group === g.id).length;
      items.push(
        <div
          key={g.id}
          className={`tab-group ${g.collapsed ? 'collapsed' : ''} ${over?.key === g.id ? 'drop-into' : ''}`}
          style={colorVar(g)}
          data-group={g.id}
          title={`${g.title || 'Unnamed group'} · ${count} ${count === 1 ? 'tab' : 'tabs'}\nClick to ${g.collapsed ? 'expand' : 'collapse'}, right-click to edit`}
          onClick={() => onToggleGroup?.(g.id)}
          onContextMenu={onGroupContext ? (e) => onGroupContext(e, g) : undefined}
          {...(onDropGroup ? dragProps({ group: g.id }) : {})}
          onDragOver={(e) => accept(e, { key: g.id })}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
          onDrop={(e) => drop(e, (d) => (d.tab ? onDropOnGroup(d.tab, g.id) : onDropGroup(d.group, t.id, false)))}
        >
          <span className={`tab-group-label ${g.title ? '' : 'empty'}`}>
            {g.title}
            {g.collapsed && <span className="tab-group-count">{count}</span>}
          </span>
        </div>,
      );
    }
    if (g?.collapsed && t.id !== activeId) return;
    const lastInGroup = g && tabs[i + 1]?.group !== g.id;
    items.push(
      <div
        key={t.id}
        className={`tab ${t.id === activeId ? 'active' : ''} ${g ? 'grouped' : ''} ${lastInGroup ? 'group-end' : ''} ${drag?.tab === t.id ? 'dragging' : ''} ${overClass(t.id)}`}
        style={g ? colorVar(g) : undefined}
        data-tab={t.id}
        role="tab"
        aria-selected={t.id === activeId}
        tabIndex={t.id === activeId ? 0 : -1}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const all = [...e.currentTarget.parentElement.querySelectorAll('[role=tab]')];
            all[all.indexOf(e.currentTarget) + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
          } else rowKeys(() => onActivate(t.id))(e);
        }}
        onClick={() => onActivate(t.id)}
        onMouseDown={(e) => e.button === 1 && onClose(t.id)}
        onContextMenu={onContext ? (e) => onContext(e, t) : undefined}
        title={[t.path ?? 'New tab', g && `Group: ${g.title || 'Unnamed'}`].filter(Boolean).join('\n')}
        {...(onDropTab ? dragProps({ tab: t.id }) : {})}
        onDragOver={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          // A tab dragged over the middle of another groups them; the edges place it before or after.
          const zone =
            drag?.tab && onGroupTabs && drag.tab !== t.id && x > 0.25 && x < 0.75
              ? 'into'
              : x > 0.5
                ? 'after'
                : 'before';
          accept(e, { key: t.id, zone });
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
        onDrop={(e) =>
          drop(e, (d) => {
            const zone = over?.key === t.id ? over.zone : 'before';
            if (d.group) onDropGroup(d.group, t.id, zone === 'after');
            else if (zone === 'into') onGroupTabs(d.tab, t.id);
            else onDropTab(d.tab, t.id, zone === 'after');
          })
        }
      >
        <Icon name="tab" size={13} className="tab-glyph" />
        <span className="tab-name">{tabName(t)}</span>
        <button
          className="tab-close"
          title="Close tab"
          onClick={(e) => {
            e.stopPropagation();
            onClose(t.id);
          }}
        >
          <Icon name="close" size={12} />
        </button>
      </div>,
    );
  });

  return (
    <div className="tabbar">
      <button className="tab-icon-btn" title="Open a repository" onClick={onOpen}>
        <Icon name="folder" size={16} />
      </button>
      <div
        className="tabs"
        role="tablist"
        aria-label="Open repositories"
        onDragOver={(e) => accept(e, { key: 'end' })}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
        onDrop={(e) => drop(e, (d) => (d.tab ? onDropTab(d.tab, null) : onDropGroup(d.group, null)))}
      >
        {items}
        <button
          className={`tab-icon-btn ${over?.key === 'end' ? 'drop-before' : ''}`}
          title={keyLabel('New tab (Ctrl+T)')}
          onClick={onNew}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      <span className="grow" />
      {onTabsList && (
        <button className="tab-icon-btn" title={keyLabel('Tabs list (Ctrl+Shift+A)')} onClick={onTabsList}>
          <Icon name="list" size={16} />
        </button>
      )}
      <button className="tab-icon-btn" title="Preferences" onClick={onSettings}>
        <Icon name="gear" size={16} />
      </button>
    </div>
  );
}
