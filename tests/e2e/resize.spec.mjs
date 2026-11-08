// Resizing panels and graph columns.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp();
const { run, waitFor } = h;
const { clickMenu } = h;
let drag, widthOf, left0, right0, refs0, graph0, toggleColumn, date0, sha0, selected0, copyRow, selected1;

test('drag the left / right panel edges and a graph column header edge to resize; saved; double-click resets', async () => {
  // --- resizing panels and graph columns ------------------------------------------
  await run(
    `$all('.tab').find((t) => t.textContent.includes('demo') && !t.textContent.match(/demo-(two|three)/)).click()`,
  );
  await waitFor(`document.querySelector('.graph-row .c-refs')`, 'graph of demo');
  drag = (sel, dx) =>
    run(`
      const h = document.querySelector(${JSON.stringify(sel)});
      const r = h.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 10;
      h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x + ${dx}, clientY: y }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: x + ${dx}, clientY: y }));
    `);
  widthOf = (sel) => `Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().width)`;
  left0 = await run(`return ${widthOf('.sidebar')}`);
  right0 = await run(`return ${widthOf('.main > .right')}`);
  await drag('.split-left', 60);
  await drag('.split-right', -40);
  await waitFor(
    `${widthOf('.sidebar')} === ${left0 + 60} && ${widthOf('.main > .right')} === ${right0 + 40}`,
    'panels resized',
  );
  refs0 = await run(`return ${widthOf('.graph-row .c-refs')}`);
  await drag('.graph-header .c-refs .splitter', 50);
  await waitFor(
    `${widthOf('.graph-row .c-refs')} === ${refs0 + 50} && ${widthOf('.graph-header .c-refs')} === ${refs0 + 50}`,
    'Refs column resized',
  );
  // The graph's lines and row bands fill a widened Graph column.
  graph0 = await run(`return ${widthOf('.graph-row .c-graph')}`);
  await drag('.graph-header .c-graph .splitter', 80);
  await waitFor(
    `${widthOf('.graph-row .c-graph')} === ${graph0 + 80} && ${widthOf('.graph-row .graph-cell')} === ${graph0 + 80}`,
    'graph cells follow the Graph column',
  );
  await run(
    `document.querySelector('.graph-header .c-graph .splitter').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
  );
  await waitFor(`${widthOf('.graph-row .graph-cell')} === ${graph0}`, 'Graph column reset');
  await waitFor(`(await window.octa.uiPrefs()).data.panelWidths?.left === ${left0 + 60}`, 'panel widths saved');
  await run(
    `$all('.split-left, .split-right, .graph-header .c-refs .splitter').forEach((h) => h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))`,
  );
  await waitFor(
    `${widthOf('.sidebar')} === ${left0} && ${widthOf('.main > .right')} === ${right0} && ${widthOf('.graph-row .c-refs')} === ${refs0}`,
    'double-click resets the widths',
  );
});

test('Commit message and the columns after it: an edge resizes the column to its right; a click on a SHA copies it', async () => {
  // Right of Commit message (which takes the room left), an edge resizes the
  // column after it; the last column has no edge.
  toggleColumn = async (label) => {
    await run(`$click('.graph-header .header-gear')`);
    await clickMenu(label);
  };
  await toggleColumn('Date / Time');
  await toggleColumn('SHA');
  await waitFor(`document.querySelector('.graph-row .c-sha')`, 'Date and SHA columns');
  date0 = await run(`return ${widthOf('.graph-row .c-date')}`);
  sha0 = await run(`return ${widthOf('.graph-row .c-sha')}`);
  await drag('.graph-header .c-msg .splitter', -40);
  await drag('.graph-header .c-date .splitter', -30);
  await waitFor(
    `${widthOf('.graph-row .c-date')} === ${date0 + 40} && ${widthOf('.graph-row .c-sha')} === ${sha0 + 30} && !document.querySelector('.graph-header .c-sha .splitter')`,
    'message and Date edges resize the next column',
  );
  await run(
    `$all('.graph-header .c-msg .splitter, .graph-header .c-date .splitter').forEach((h) => h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))`,
  );
  await waitFor(
    `${widthOf('.graph-row .c-date')} === ${date0} && ${widthOf('.graph-row .c-sha')} === ${sha0}`,
    'reset',
  );
  // A click on a SHA copies it and leaves the selection alone.
  selected0 = await run(`return document.querySelector('.graph-row.selected')?.id`);
  copyRow = await run(
    `const r = $all('.graph-row').find((x) => x.querySelector('.sha-copy') && !x.classList.contains('selected')); r.querySelector('.sha-copy').click(); return r.id`,
  );
  await waitFor(`$t('.toast, .sb-note', 'Copied to clipboard')`, 'SHA copied');
  selected1 = await run(`return document.querySelector('.graph-row.selected')?.id`);
  if (selected1 !== selected0) throw new Error(`clicking ${copyRow}'s SHA changed the selection to ${selected1}`);
  await toggleColumn('✓ Date / Time');
  await toggleColumn('✓ SHA');
  await waitFor(`!document.querySelector('.graph-row .c-sha')`, 'Date and SHA columns off');
});
