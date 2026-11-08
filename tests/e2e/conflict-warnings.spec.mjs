// Conflict warnings before a merge.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
let fixture, demo, main;
test.beforeAll(() => ({ fixture, demo, main } = h));

test('conflict warnings: target found from the reflog, warning with the conflicting file once the target moves, Merge from the popover hits that conflict, "Choose target branches in Preferences" opens the rules', async () => {
  // Conflict warnings: the toolbar warns before a merge would conflict
  {
    const startBranch = gitc(demo, 'branch', '--show-current');
    const cpo = path.join(fixture, 'cp-origin.git');
    const cpw = path.join(fixture, 'cp-work');
    gitc(fixture, 'clone', '-q', '--bare', demo, cpo);
    gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'before conflict test');
    gitc(demo, 'remote', 'add', 'cp', cpo);
    gitc(demo, 'fetch', '-q', 'cp');
    gitc(demo, 'switch', '-q', '-c', 'topic', `cp/${main}`);
    fs.writeFileSync(path.join(demo, 'README.md'), '# Topic readme\n');
    gitc(demo, 'commit', '-qam', 'Topic readme');
    await waitFor(
      `$all('.tb-big')[1]?.textContent === 'topic' && document.querySelector('.tool.cd.clean .tool-btn')?.title === 'No conflicts detected against cp/${main}'`,
      'clean target check',
    );
    gitc(fixture, 'clone', '-q', '-b', main, cpo, cpw);
    fs.writeFileSync(path.join(cpw, 'README.md'), '# Upstream readme\n');
    gitc(cpw, 'commit', '-qam', 'Upstream readme');
    gitc(cpw, 'push', '-q', 'origin', `HEAD:${main}`);
    gitc(demo, 'fetch', '-q', 'cp');
    await waitFor(
      `$all('.tool.cd.conflict').length && $tool('Conflicts').querySelector('.badge')?.textContent === '1'`,
      'conflict detected',
    );
    await run(`$tool('Conflicts').querySelector('.tool-btn').click()`);
    await waitFor(
      `$t('.cd-title', 'Conflict Detected with Merge Target') && $t('.cd-explain', 'will cause conflicts') && $t('.cd-explain .branch-pill.from', 'cp/${main}')`,
      'conflict popover',
    );
    await run(`$click('.cd-files-toggle')`);
    await waitFor(`$t('.cd-files li', 'README.md')`, 'conflicting files');
    await shot('24-conflict-warnings');
    const options = await run(`return $all('.cd-option').map((b) => b.textContent.trim())`);
    if (
      options.join('|') !==
      `Rebase onto cp/${main}|Merge cp/${main} into this branch|Choose target branches in Preferences`
    )
      throw new Error('options ' + options);
    if (gitc(demo, 'status', '--porcelain')) throw new Error('the check touched the working tree');
    await run(`$click('.cd-option', 'Merge cp/')`);
    await waitFor(
      `$t('.wip-title', 'Merge conflicts detected') && $t('.file-row', 'README.md') && !$all('.tool.cd').length`,
      'merge stops on the predicted conflict',
    );
    await run(`$click('.abort-btn', 'Abort Merge')`);
    await waitFor(`$t('.modal h3', 'Abort merge')`, 'abort confirm');
    await run(`$click('.modal button', 'Abort')`);
    await waitFor(`$all('.tool.cd.conflict').length`, 'warning back after abort');
    await run(`$tool('Conflicts').querySelector('.tool-btn').click()`);
    await waitFor(`$t('.cd-option', 'Choose target branches in Preferences')`, 'popover again');
    await run(`$click('.cd-option', 'Choose target branches in Preferences')`);
    await waitFor(`$t('.pref-row', 'Target branches')?.querySelector('textarea')`, 'conflict preferences');
    await run(`$type($t('.pref-row', 'Target branches').querySelector('textarea'), '!cp/**')`);
    await run(
      `$t('.pref-row', 'Target branches').querySelector('textarea').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    );
    await waitFor(`$t('.pref-row', 'No branch matches these rules')`, 'remote excluded in preferences');
    await shot('25-conflict-prefs');
    await run(
      `const t = $t('.pref-row', 'Target branches').querySelector('textarea'); $type(t, ''); t.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    );
    await waitFor(
      `$t('.pref-row', 'Current target')?.textContent.includes('cp/${main}') && $t('.pref-row', '1 conflicting file')`,
      'target found again',
    );
    await run(`$click('.pref-exit')`);
    await waitFor(`$all('.tool.cd.conflict').length`, 'warning back after clearing the rules');
    gitc(demo, 'switch', '-q', startBranch);
    gitc(demo, 'branch', '-q', '-D', 'topic');
    gitc(demo, 'remote', 'remove', 'cp');
    gitc(demo, 'stash', 'pop', '-q');
    // back on the starting branch, with local branches as possible targets now that cp is gone
    await waitFor(
      `$all('.tb-big')[1]?.textContent === ${JSON.stringify(startBranch)} && !$all('.tool.cd .tool-btn').some((b) => b.title.includes('cp/'))`,
      'cp no longer a target',
    );
    if (await run(`return $all('.tb-left .tool.cd').length !== $all('.tool.cd').length`))
      throw new Error('conflict indicator is not next to the branch');
  }
});
