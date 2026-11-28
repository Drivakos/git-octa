// Web permissions, accessibility and a small window.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

// A fake camera and microphone, so a machine without them (CI) still reaches
// the permission check instead of failing with "no device" first.
const h = useApp({ setup: () => ({ args: ['--use-fake-device-for-media-stream'] }) });
const { run, waitFor, key, shot } = h;
const { send } = h;

test('web permissions: notifications granted; geolocation, camera and microphone denied', async () => {
  // Web permissions: the page gets desktop notifications and nothing else.
  {
    const states = await run(
      `return Promise.all(['notifications', 'geolocation', 'camera', 'microphone'].map((name) => navigator.permissions.query({ name }).then((s) => s.state)))`,
    );
    if (JSON.stringify(states) !== JSON.stringify(['granted', 'denied', 'denied', 'denied']))
      throw new Error('permission states ' + states);
    const media = await run(
      `return navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name)`,
    );
    if (media !== 'NotAllowedError') throw new Error('microphone request ' + media);
  }
});

test('an opaque window keeps the system title bar', async () => {
  const hidden = await run(`return {
    page: document.documentElement.classList.contains('traffic-lights'),
    drag: getComputedStyle(document.querySelector('.tabbar')).webkitAppRegion,
  }`);
  if (hidden.page || hidden.drag !== 'none') throw new Error('title bar ' + JSON.stringify(hidden));
});

test('accessibility: list, tab and dialog roles with names, Tab kept in dialogs, keyboard context menus, Enter opens a file row', async () => {
  // Keyboard and screen readers: roles, names, a dialog keeps the focus,
  // menus and rows work from the keyboard.
  {
    const realKey = async (key, code, vk, modifiers = 0) => {
      for (const type of ['rawKeyDown', 'keyUp'])
        await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers });
    };
    await run(`$click('.graph-row.wip')`).catch(() => {});
    const roles = await run(`return {
      graph: document.querySelector('.graph-scroll').getAttribute('role'),
      selected: document.querySelector('.graph-row.wip').getAttribute('aria-selected'),
      tabs: document.querySelector('.tabs').getAttribute('role') + '/' + document.querySelector('.tab.active').getAttribute('role'),
      fileRow: document.querySelector('.file-row:not(.dir)')?.getAttribute('role') + '/' + document.querySelector('.file-row:not(.dir)')?.tabIndex,
      sideItem: document.querySelector('.side-item')?.getAttribute('role') + '/' + document.querySelector('.side-item')?.tabIndex,
      sideHead: document.querySelector('.side-head').getAttribute('role'),
      summary: document.querySelector('.summary').getAttribute('aria-label'),
      toasts: document.querySelector('.toasts').getAttribute('aria-live'),
    }`);
    const want = {
      graph: 'listbox',
      selected: 'true',
      tabs: 'tablist/tab',
      fileRow: 'listitem/0',
      sideItem: 'listitem/0',
      sideHead: 'button',
      summary: 'Commit summary',
      toasts: 'polite',
    };
    if (JSON.stringify(roles) !== JSON.stringify(want)) throw new Error('roles ' + JSON.stringify(roles));
    // A dialog is named by its heading and Tab stays inside it.
    await key('/', { ctrl: true });
    await waitFor(`document.querySelector('.modal[role=dialog][aria-modal=true]')`, 'shortcuts dialog');
    const named = await run(
      `const m = document.querySelector('.modal'); return document.getElementById(m.getAttribute('aria-labelledby'))?.textContent`,
    );
    if (named !== 'Keyboard shortcuts') throw new Error('dialog name ' + named);
    await run(`document.querySelector('.modal .dialog-actions button').focus()`);
    await realKey('Tab', 'Tab', 9);
    if (!(await run(`return document.querySelector('.modal').contains(document.activeElement)`)))
      throw new Error('Tab left the dialog');
    await key('Escape');
    await waitFor(`!document.querySelector('.modal')`, 'shortcuts dialog closed');
    // A context menu takes the focus; ↓ moves through its items.
    await run(`$ctx($t('.graph-scroll .graph-row', 'Commit number 2'))`);
    await waitFor(`document.activeElement?.getAttribute('role') === 'menuitem'`, 'menu focused');
    const first = await run(`return document.activeElement.textContent`);
    await realKey('ArrowDown', 'ArrowDown', 40);
    const second = await run(`return document.activeElement.textContent`);
    if (
      first === second ||
      !(await run(`return document.querySelector('.context-menu[role=menu]').contains(document.activeElement)`))
    )
      throw new Error(`menu keys: ${first} → ${second}`);
    await key('Escape');
    await waitFor(`!document.querySelector('.context-menu')`, 'menu closed');
    // Enter on a file row opens its diff.
    await run(`document.querySelector('.file-row:not(.dir)').focus()`);
    await realKey('Enter', 'Enter', 13);
    await waitFor(`document.querySelector('.file-row.active')`, 'Enter opened the file');
    await key('Escape');
  }
});

test('in a 1000 × 600 window the left panel folds, the graph keeps 540 px and the commit button stays in view', async () => {
  // The smallest window (1000 × 600): the side panels give way so commit
  // messages keep room, and the commit button stays above the status bar.
  {
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 600, deviceScaleFactor: 1, mobile: false });
    await waitFor(
      `document.querySelector('.main.compact') && window.innerWidth === 1000`,
      'left panel folded in a narrow window',
    );
    const fits = await run(`
      const center = document.querySelector('main.center').getBoundingClientRect().width;
      const btn = document.querySelector('.commit-btn').getBoundingClientRect();
      const aside = document.querySelector('aside.right').getBoundingClientRect();
      return { center, btnInside: btn.bottom <= aside.bottom + 0.5 };
    `);
    await shot('70-small-window');
    await send('Emulation.clearDeviceMetricsOverride');
    if (fits.center < 540 || !fits.btnInside) throw new Error('small window ' + JSON.stringify(fits));
    await waitFor(`!document.querySelector('.main.compact')`, 'left panel back at full size');
  }
});
