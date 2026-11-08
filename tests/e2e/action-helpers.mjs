// Helpers for the specs that perform the commit, branch, tag and remote
// actions: a recorded clipboard, a scripted Save dialog, Redo, and picking
// graph rows and left-panel items.
import fs from 'node:fs';
import path from 'node:path';

export function actionHelpers(h) {
  const { run, waitFor } = h;
  const x = {};

  // The clipboard is the system's and other test runs share it: record what
  // the app copies instead.
  x.recordClipboard = () =>
    h.app.evaluate(({ clipboard }) => {
      globalThis.copiedTexts = [];
      clipboard.writeText = (text) => void globalThis.copiedTexts.push(String(text));
    });
  x.copied = () => h.app.evaluate(() => globalThis.copiedTexts);
  // Clicks `item` in the menu and waits until the app copies something; returns it.
  x.copyFromMenu = async (item) => {
    const before = (await x.copied()).length;
    await h.clickMenu(item);
    await h.until(async () => (await x.copied()).length > before, `copied: ${item}`);
    return (await x.copied()).at(-1);
  };

  // The next Save dialog saves to `file`.
  x.saveNextAs = (file) =>
    h.mainEval(`(() => {
      const { dialog } = process.mainModule.require('electron');
      const real = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => {
        dialog.showSaveDialog = real;
        return { canceled: false, filePath: ${JSON.stringify(file)} };
      };
    })()`);

  // Redoes `label` with the toolbar's Redo.
  x.redo = async (label) => {
    const btn = `$tool('Redo').querySelector('button')`;
    await waitFor(`!${btn}.disabled && ${btn}.title.startsWith(${JSON.stringify(`Redo ${label}`)})`, `Redo ${label}`);
    await run(`${btn}.click()`);
  };

  x.toast = (text, what = text, timeout) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, what, timeout);

  // Graph rows by exact subject (the row's text also has the description).
  x.row = (subject) =>
    `$all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.firstChild?.textContent === ${JSON.stringify(subject)})`;
  // Waits until the graph's row `i` (0 the newest) has `subject`.
  x.rowIs = (i, subject, what = `${subject} at row ${i}`) =>
    waitFor(
      `$all('.graph-scroll .msg-text')[${i}]?.firstChild?.textContent === ${JSON.stringify(subject)}`,
      what,
      10000,
    );
  x.hasRow = (subject) => waitFor(x.row(subject), `row ${subject}`);
  x.clickRow = (subject, mods = '') =>
    run(`${x.row(subject)}.dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`);
  x.rowMenu = async (subject) => {
    await x.hasRow(subject);
    await run(`$ctx(${x.row(subject)})`);
  };
  // Opens the context menu of `target` (a page expression) until it offers
  // `item`, then clicks it: the menu is built from what the app last read, and
  // it reads the repository again shortly after the tests change it.
  x.menu = async (target, item) => {
    await waitFor(target, `menu target for ${item}`);
    await h.clickUntil(`$ctx(${target})`, h.menuItem(item), `menu offers ${item}`, 5);
    await h.clickMenu(item);
  };
  // Selects the commits (newest first) with a click and Ctrl+clicks.
  x.selectRows = async (...subjects) => {
    await x.hasRow(subjects.at(-1));
    await x.clickRow(subjects[0]);
    for (const s of subjects.slice(1)) await x.clickRow(s, 'ctrlKey: true');
    await waitFor(`$t('.commit-head', '${subjects.length} commits selected')`, `${subjects.length} commits selected`);
  };

  // Left-panel branches by full name (their title, with "→ upstream" when
  // they track one), and tags or remotes by their shown name.
  x.item = (name) =>
    `$all('.side-item').find((e) => e.title === ${JSON.stringify(name)} || e.title.startsWith(${JSON.stringify(`${name} → `)}))`;
  x.named = (name) =>
    `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === ${JSON.stringify(name)})`;

  // Commits a new file per subject.
  x.commitFiles = (...subjects) => {
    for (const s of subjects) {
      const f = `${s.toLowerCase().replace(/\W+/g, '-')}.txt`;
      fs.writeFileSync(path.join(h.demo, f), `${s}\n`);
      h.gitc(h.demo, 'add', f);
      h.gitc(h.demo, 'commit', '-qm', s);
    }
  };
  x.sha = (rev) => h.gitc(h.demo, 'rev-parse', rev);
  x.short = (rev) => x.sha(rev).slice(0, 7);
  x.subjects = (n, rev = 'HEAD') => h.gitc(h.demo, 'log', `-${n}`, '--format=%s', rev);
  // The current branch, '' when detached.
  x.current = () => h.gitc(h.demo, 'branch', '--show-current');
  // Opens `target`'s menu, then its `item` submenu, and clicks `sub` there.
  // The whole sequence is retried with a fresh menu: under load a refresh can
  // rebuild the menu between the clicks and leave the submenu closed.
  x.submenu = async (target, item, sub) => {
    const sel = `$all('.context-menu.nested .menu-item').find((b) => b.textContent.trim() === ${JSON.stringify(sub)})`;
    await waitFor(target, `menu target for ${item}`);
    for (let i = 0; ; i++) {
      try {
        await h.closeMenu();
        await h.clickUntil(`$ctx(${target})`, h.menuItem(item), `menu offers ${item}`, 5);
        await run(`${h.menuItem(item)}?.click()`);
        return await waitFor(`(() => { const b = ${sel}; b?.click(); return !!b; })()`, `submenu item ${sub}`, 3000);
      } catch (e) {
        if (i === 4) throw e;
      }
    }
  };
  // A bare clone of the demo in the fixture, added as remote `name` and fetched.
  x.addRemote = (name) => {
    const dir = path.join(h.fixture, `${name}.git`);
    h.gitc(h.fixture, 'clone', '-q', '--bare', h.demo, dir);
    h.gitc(h.demo, 'remote', 'add', name, dir);
    h.gitc(h.demo, 'fetch', '-q', name);
    return dir;
  };
  // A clean working copy: the fixture's edits and untracked file removed.
  x.cleanWorkingCopy = () => {
    h.gitc(h.demo, 'checkout', '--', 'app.txt');
    fs.rmSync(path.join(h.demo, 'notes.txt'), { force: true });
  };
  x.check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  return x;
}
