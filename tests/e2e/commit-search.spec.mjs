// Ctrl+F commit search by message, changes and path.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
let searchKey;

test("Ctrl+F search dims non-matching commits and steps through 3 matches with Enter and the arrow keys; ← → step in and out of a match's files", async () => {
  await key('f', { ctrl: true });
  await waitFor(`document.querySelector('.search-bar input')`, 'search bar');
  await run(`$type('.search-bar input', 'login')`);
  await waitFor(`$all('.graph-row.dim').length >= 4`, 'non-matches dimmed');
  await run(
    `document.querySelector('.search-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
  await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, 'first match selected');
  searchKey = (k) =>
    run(
      `document.querySelector('.search-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true }))`,
    );
  await searchKey('ArrowDown');
  await waitFor(`/2 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Down steps to the next match');
  await searchKey('ArrowUp');
  await searchKey('ArrowUp');
  await waitFor(`/3 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Up wraps to the last match');
  await searchKey('ArrowDown');
  await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Down wraps to the first match');
  // ← → in the box step in and out of the match's files, as they do outside it.
  {
    const cursor = `document.querySelector('.commit-panel .file-row.cursor')`;
    await waitFor(`document.querySelector('.commit-panel .file-row')`, "the match's files");
    await searchKey('ArrowRight');
    await waitFor(`${cursor} && !document.querySelector('.diff-view')`, '→ in the search box steps into the files');
    await searchKey('ArrowRight');
    await waitFor(`document.querySelector('.diff-view')`, '→ again opens the diff');
    await key('ArrowRight');
    await waitFor(
      `!document.querySelector('.diff-view') && document.activeElement === document.querySelector('.search-bar input')`,
      'closing the diff goes back to the search box',
    );
    await searchKey('ArrowLeft');
    await waitFor(`!${cursor}`, '← back to the match');
    await searchKey('ArrowDown');
    await waitFor(`/2 of 3/.test(document.querySelector('.search-bar').textContent)`, '↓ steps matches again');
    await searchKey('ArrowUp');
    await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, '↑ back to the first match');
  }
  await shot('06-search');
  await key('Escape');
});

test('Ctrl+F searches by the text a commit added or removed, and by the path of a file it changed', async () => {
  {
    // By change: only "Polish login" added a line with "more", so it is selected at once.
    await key('f', { ctrl: true });
    await waitFor(`document.querySelector('.search-bar input')`, 'search bar');
    await run(`$click('[data-test=search-by] button', 'Changes')`);
    await run(`$type('.search-bar input', 'MORE')`);
    await waitFor(
      `/1 of 1/.test(document.querySelector('.search-bar').textContent) && $t('.commit-panel', 'Polish login')`,
      'the commit that added the text',
    );
    await shot('06b-search-changes');
    // By path: the two commits that changed login.txt.
    await run(`$click('[data-test=search-by] button', 'Path')`);
    await run(`$type('.search-bar input', 'LOGIN.txt')`);
    await waitFor(
      `/ of 2/.test(document.querySelector('.search-bar').textContent)`,
      'the commits that changed the file',
    );
    await run(`$click('[data-test=search-by] button', 'Message')`);
    await key('Escape');
  }
});
