# Development

Everything for working on Git Octa itself: running it from source, how the code is laid out and how it is tested. To send a change, start with [CONTRIBUTING.md](../CONTRIBUTING.md).

## Run from source

```bash
npm install
npm start          # builds the UI and opens the app
```

If `npm install` skipped Electron's download step (the app fails with
"Electron failed to install correctly"), fetch the binary once with:

```bash
node node_modules/electron/install.js
```

## Layout

- `electron/main.js` – start-up: sets up git and the credential helper, registers the handlers, opens the window
- `electron/window.js` – the window (crash and hang recovery, messages to the page); `electron/open-repos.js` – the
  repositories open in tabs and the `.git` watcher
- `electron/handlers/` – the page's IPC channels, one file per area (git, repositories, preferences, hosting, agents,
  dashboard, AI, reports…); `channel.js` checks every sender and wraps results
- `electron/external-tools.js` (terminals, editors), `electron/profiles.js`, `electron/ssh-keys.js`,
  `electron/git-executable.js`, `electron/fonts.js` – what the Preferences pages run
- `electron/ai.js` – AI providers and prompts; `electron/settings.js` – settings and encrypted API keys
- `electron/git.js` – every git operation the UI can run (argument-validated, no shell), put together from
  `electron/git/`: one module per domain (history, working copy, commits, branches, remotes, stash…), plus
  `run.js` (spawning git, timeouts, cancel), `validate.js` (argument checks) and `ops.js`, the operations the
  renderer can call
- `electron/askpass-server.js`, `electron/askpass.js` – credential prompts
- `electron/hosting.js` – pull requests and issues of the hosted remotes, from the providers in
  `electron/hosting/`: `github.js` (github.com and Enterprise Server), `gitlab.js` (gitlab.com and Self-Managed), `bitbucket.js` (Cloud),
  `bitbucket-dc.js` (Data Center) and `azure.js` (Azure DevOps), each with its API calls, sign-in and
  HTTPS credentials; `shared.js` has what they share (the browser sign-in, remote URL parsing)
- `src/` – React UI (`App.jsx` holds the shared state and wires the pieces below; `graph.js` lays out lanes)
- `src/hooks/` – state with its effects, one area each: the interface's preferences (`usePreferences`), the selection and open diff (`useSelection`), the open repository's data, tabs, theme, toasts, hosting, auto-fetch, search, keyboard shortcuts
- `src/storage.js` – the interface's preferences, saved in `settings.json` through the main process; `src/selection.js` – the graph's selection rules
- `src/actions/` – git actions by domain, `src/menus/` – context menus, `src/commands.jsx` – the command palette and shortcut handlers; all built from a `ctx` that `App.jsx` passes on each render

## Tests

```bash
npm test                  # unit, integration, regression, then end-to-end; stops at the first tier that fails
npm run test:unit         # tests/unit/: pure logic, about a second
npm run test:integration  # tests/integration/: real git, child processes, local mock servers
npm run test:regression   # tests/regression/: one test per fixed bug, including the ones that drive the app
npm run test:e2e          # builds, then runs the UI tests (Playwright, tests/e2e/)
npm run test:git          # only the git layer (tests/integration/git-ops.test.mjs)
npm run test:coverage     # every tier, then what they ran of electron/ and src/
npm run coverage:changed  # after test:coverage: lines added since origin/main that no test runs
```

The tiers go from cheap to expensive, and each test belongs in the cheapest one that can prove it:

| Tier        | Runs                           | Time    | Put a test here when                                              |
| ----------- | ------------------------------ | ------- | ----------------------------------------------------------------- |
| Unit        | `node:test`, files in parallel | ~1 s    | it checks logic that needs no git, no other process and no socket |
| Integration | `node:test`, files in parallel | ~45 s   | it needs a real repository, a child process or a local server     |
| Regression  | `node:test`, then Playwright   | ~10 s   | it pins a bug that was fixed (see below)                          |
| End-to-end  | Playwright, the built app      | minutes | only the running interface or main process can show it            |

Unit tests run with `tests/unit/isolation.mjs` loaded first. It makes starting a process, opening a server or connecting a socket throw, and fails the file on exit even when the code under test caught the error. If it fails a test, the test is an integration test. A module tested in both tiers keeps the same file name in each.

### Regression tests

A regression test pins one bug that was found and fixed, so it can't come back unnoticed. Every fix ships one, in `tests/regression/`:

- Write it first, from the bug as reported (the same steps or data), and check it fails before fixing the code.
- One file per bug, named after what broke (`remote-branch-already-deleted.test.mjs`), starting with a comment that says what the user saw and the version that fixed it.
- Use the level the bug needs: a Node test (`*.test.mjs`, run by `npm run test:regression:node`) when a module shows it, a Playwright spec in `tests/regression/ui/` (`npm run test:regression:ui`, the `regression` project) when only the running app does. `tests/regression/scratch.mjs` makes throwaway repositories; the specs use `tests/e2e/harness.mjs`.
- Never loosen or remove one when the feature around it changes. A feature test may change what it checks; a regression test may not.

For a visual or layout bug (CSS, a glyph, spacing), assert the geometry in a Playwright spec (in `tests/regression/ui/` for a fix) rather than comparing screenshots, which differ by OS, fonts and GPU. For example:

```js
// Two branch pills on consecutive lines of a conflict warning keep a gap.
await h.waitFor(
  `(([a, b]) => a.bottom < b.top)($all('.cd-explain .branch-pill').map((p) => p.getBoundingClientRect()))`,
  'a gap between the branch pills',
);
```

Run one file with `node --test <file>`; for a unit file, add `--import ./tests/unit/isolation.mjs` first.

The UI tests' windows are invisible and never take the focus, so the computer stays usable while they run. `E2E_SHOW=1 npm run test:e2e` shows them.

`npm run test:coverage` counts the main process and the interface, whose bundle is built unminified with source maps for it. It prints the least covered files and writes `tests/.out/coverage/index.html` (line by line) and `uncovered-functions.json`. `node scripts/coverage.mjs` prints the last run's report again.

CI requires every line a pull request adds to `electron/` or `src/` to run in a test. On Linux it records coverage while the suites run, then `scripts/changed-coverage.mjs` checks the pull request's added lines against it. Lines that aren't code (comments, blank lines, a lone brace) don't count, and a changed file that no test loads fails as a whole.

CI also posts the result as one comment on the pull request, updated on each run: the share of added lines that run in a test (it must be 100%), the lines that don't, and the whole app's line coverage. Pull requests from forks get no comment, since their token can't write; the check still runs.

The git suite uses `node:test`. Run one test by name; steps that build on each
other are grouped in a chain, so name the chain to run them:

```bash
node --test --test-name-pattern="Auto-Focus" tests/integration/git-ops.test.mjs
```

Before committing, lint, format and type-check the code (CI checks all three):

```bash
npm run lint       # ESLint, including the React hooks rules
npm run format     # Prettier
npm run typecheck  # the IPC contract
```

`electron/ipc.d.ts` lists every IPC channel and its arguments. `npm run
typecheck` checks the handlers in `electron/handlers/`, the preload bridge and `src/api.js`
against it, and the git suite checks that every channel has a handler and
that every operation the renderer names exists.

The UI tests are Playwright specs in `tests/e2e/`, one file per feature. Each
file starts its own Git Octa on a fresh demo repository with a
password-protected local git server, under `tests/.out/e2e/<file>/`, with its
own data folder, global git config, GPG home and SSH key folder there, so your
settings, keys and saved credentials are never touched. The tests in a file run
in order and share that app; a failure stops only its own file. A file fails
too when the page logged an error or warning.

```bash
npx playwright test tests/e2e/stash.spec.mjs     # one feature (after npm run build)
npx playwright test -g "interactive rebase"      # tests by name
npx playwright test --project regression         # the UI regression specs
```

`tests/e2e/harness.mjs` holds the helpers the tests use (`run` and `waitFor`
evaluate in the page, `mainEval` in the main process, which answers native
dialogs). Screenshots and the app's log for each file are in its folder.
