# Contributing to Git Octa

Thanks for helping. Bug reports, fixes and ideas are all welcome.

## Where things go

| You have | Where |
|---|---|
| A bug | A [GitHub issue](https://github.com/Drivakos/git-octa/issues/new/choose), using the bug template |
| An idea for a feature | A GitHub issue, using the feature template. Please open one before writing a large change, so we can agree on it first. |
| A security problem | Never in a public issue. See [SECURITY.md](SECURITY.md). |
| A question | <help@gitocta.com>, or Help ▸ Contact Support in the app |

## Set up

You need Node.js 24 or later and git.

```bash
npm install
npm start          # builds the interface and opens the app
```

If the app says "Electron failed to install correctly", run
`node node_modules/electron/install.js` once. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains
the layout and every test suite.

## How a change lands

Every change, the maintainer's included, goes through a pull request.
`main` is always releasable.

```
branch from main ─► pull request ─► CI passes ─► squash-merge ─► main ─► delete the branch
```

1. **Branch from an up-to-date `main`**, named `<type>/<short-slug>`, with
   the issue number when there is one: `fix/123-stash-drop`,
   `feat/background-transparency`. Types: `feat`, `fix`, `refactor`,
   `test`, `docs`, `chore`, `ci`.
2. **Title the pull request like a commit**: `type(scope): summary`, e.g.
   `fix(remotes): deleting a remote branch already gone succeeds`. Pull
   requests are squash-merged, so the title becomes the one commit on `main`.
3. **CI must pass.** It runs the same checks as below on every pull request.
4. **Delete the branch once it's merged**, locally and on GitHub if it's
   still there. A release's `release/vX.Y.Z` branch goes once the release is
   published.

## Before you open a pull request

```bash
npm run lint
npm run format:check
npm run typecheck
npm test           # unit, integration, regression, then end-to-end tests; stops at the first that fails
```

- **One change per pull request**, with tests for what it adds. A fix adds a
  regression test in `tests/regression/` that fails without it
  ([docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#regression-tests)).
- **Every added line is tested.** CI fails a pull request when a line it adds
  to `electron/` or `src/` never runs in a test (comments and blank lines
  don't count), and comments the percentage and any missed lines on the pull
  request. To check locally: `npm run test:coverage`, then
  `npm run coverage:changed`.
- **Changelog:** a change users can see adds an entry under `## Unreleased` in
  [CHANGELOG.md](CHANGELOG.md), in plain words about what they see. No file
  or function names. `npm test` checks the format.
- **Interface:** anything that waits for data shows a skeleton of itself, not
  a spinner or "Loading…" (see `src/components/Loading.jsx`). Reuse the icons
  in `src/icons.jsx` before adding one.
- **Every OS:** Git Octa runs on macOS, Windows and Linux. Paths, shells,
  keyboard shortcuts and file permissions must work on all three.
- **Commit messages:** `type(scope): summary`, then the why. Don't hard-wrap
  the body: one line per paragraph.
- **Nothing private:** no tokens, keys, personal data or local paths in code,
  tests or commits. Don't name other Git clients.

## License

Git Octa is MIT licensed. By sending a pull request you agree to license your
contribution under the [MIT License](LICENSE). The name and logo aren't part
of that license ([TRADEMARKS.md](TRADEMARKS.md)), so a fork needs its own
name and icon.
