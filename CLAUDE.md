# Git Octa

An Electron + React Git client. The main process is in `electron/`, the interface in `src/` (built with Vite into `dist/`), tests in `tests/` (`unit/`, `integration/`, `regression/`, `e2e/`). The website (downloads, `/docs`, `/changelog`) is a separate repository, `git-octa-website`, expected next to this one.

## Commands

- `npm start`: build the interface and open the app
- `npm test`: unit, then integration, regression and end-to-end tests; stops at the first tier that fails
- `npm run test:unit`: pure logic, in about a second
- `npm run test:integration`: real git, child processes and local mock servers
- `npm run test:regression`: one test per fixed bug (`test:regression:node`, then `test:regression:ui`, which builds and drives the app)
- `npm run test:e2e`: builds, then runs the UI end-to-end tests (Playwright)
- `npm run test:git` / `npm run test:git:bundled`: the git layer against the system git / the bundled git
- `npm run lint`, `npm run typecheck`, `npm run format:check`

## Interface conventions

- **Every loading state gets its own skeleton.** Any section or component that waits for data shows a skeleton of itself, never a bare spinner or "Loading…". Build it from the component's own classes, with `Bar` placeholders where the content goes and real text for fixed labels, wrapped in `Shape` ([src/components/Loading.jsx](src/components/Loading.jsx)). Keep it next to its component. If the component is lazy-loaded, put the skeleton in a file the app already loads (e.g. [src/components/PanelSkeletons.jsx](src/components/PanelSkeletons.jsx)). `Dots` marks background work in the status bar, the one place with no edge to run a bar along; `BusyBar` marks it everywhere else, along the edge of whatever is loading or inline where there is only room for a short strip; `Spinner` marks the button you just pressed; and `Loader` is a line of text with a `BusyBar` under it. Work that reports a percentage uses `ProgressRing` ([src/components/Motion.jsx](src/components/Motion.jsx)) instead of any of them.
- **Reuse icons.** Use an existing icon from [src/icons.jsx](src/icons.jsx) wherever one fits, and the same icon for the same meaning everywhere (e.g. `chevron` for anything that folds). Add a new path only when nothing there fits.

## Test tiers

Put each test in the cheapest tier that can prove it ([docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#tests)). CI and `npm test` run the tiers cheapest first, so the end-to-end tests start only once the others pass.

- **Unit** (`tests/unit/`): pure logic. Temp files are fine; git, other processes and sockets are not, and [tests/unit/isolation.mjs](tests/unit/isolation.mjs) fails the file if a test tries.
- **Integration** (`tests/integration/`): real git repositories, child processes, local mock servers and sockets.
- **Regression** (`tests/regression/`): one file per fixed bug, `tests/regression/ui/` for a bug only the running app shows.
- **End-to-end** (`tests/e2e/`): what only the running app shows.
- A module tested in two tiers keeps the same file name in each (`unit/hosting.test.mjs`, `integration/hosting.test.mjs`).

**Every fix ships a regression test that fails without it**, in `tests/regression/`, in the same commit. Write it first and check it fails before fixing the code. Name the file after what broke and start it with a comment saying what the user saw and the version that fixes it. Use the level the bug needs: a Node test (`*.test.mjs`) when a module shows it, a spec in `tests/regression/ui/` when only the app does. Never loosen or remove a regression test when the feature around it changes. Build scripts count too.

**Visual and layout bugs:** assert the geometry in a Playwright spec, in `tests/regression/ui/` for a fix (bounding boxes that must not overlap, a gap above 0, text not clipped, an element inside its container), not a pixel snapshot, which changes with the OS, fonts and GPU.

## Git workflow

GitHub Flow: every change reaches `main` through a squash-merged pull request ([CONTRIBUTING.md](CONTRIBUTING.md#how-a-change-lands)).

- **Never commit to `main`**, releases included. Start each change on a branch from an up-to-date `main`, named `<type>/<short-slug>` (`feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`). One change per branch.
- **Commit messages** follow `type(scope): summary`, then the why.
- **After a merge:** once a pull request is merged (and, for a release, once the release is published), delete its branch locally and on `origin` if it's still there.
- **Pushing and pull requests:** push a branch and open its pull request only when asked. The pull request title is the commit that lands on `main`, so write it in the same form.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every pull request and push to `main`; release tags run it again before building ([.github/workflows/build.yml](.github/workflows/build.yml)).

## Before committing

- Run `npm test` before each commit (unit, integration, then end-to-end). Before a release, check that every line added since the last tag runs in a test (`/release` step 2); the tag's workflow runs both git suites.
- Treat this repository as public, so commit no secrets, tokens or personal data, and don't name other Git clients.
- Never hard-wrap commit message bodies: one line per paragraph.

## Changelog

Every user-visible change adds an entry under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md), in the same commit.

- Use the headings New, Improved, Fixed and Security.
- Write for users: describe what they see, never the code. No file names, function names or commit hashes.
- A security fix says exactly "Security improvements." and nothing more.
- `node scripts/changelog.mjs check` enforces these rules, and `npm test` runs it.

What happens at release time ([scripts/changelog.mjs](scripts/changelog.mjs)):

- `npm version <x>` refuses to bump while Unreleased is empty.
- Otherwise it moves the Unreleased entries under the new version and writes the website's `src/data/changelog.json`. The website's path is `GITOCTA_WEBSITE`, or `../git-octa-website` by default. `/release` writes it again once the release is published and pushes it to the website's `main`.
- The GitHub release notes are `node scripts/changelog.mjs notes <x>`, which both `/release` and CI use.

## Help and user docs

- **Support email:** users write to `help@gitocta.com`.
  - Help ▸ Contact Support and Request a Feature open an email draft with the version and OS filled in ([electron/menu.js](electron/menu.js)).
  - The app's window may only open `https:` and `mailto:` links ([electron/window.js](electron/window.js)).
- **Releases live in this repository** (`Drivakos/git-octa`), which is public. `Drivakos/git-octa-releases` held them up to 0.12.2: keep it public and publish nothing new there, since apps from 0.8.2 to 0.11.x read only it and reach 0.12.2 from it (0.8.1 and earlier read only this repository).
- **The user docs** are at `https://gitocta.com/docs` (`src/app/docs/page.tsx` in the website repository). When a change alters what users see (labels, menus, shortcuts, settings), update that page too.
- **Re-capturing the screenshots:** run `npm run build` here, then `npm run screenshots` in the website repository (`scripts/screenshots/docs.mjs` and `capture.mjs`).
  - The scripts use a demo repository and must never show the data of whoever runs them.
  - They don't shoot Preferences ▸ Integrations ▸ GitHub, because the app reads the GitHub CLI's login from the system keychain.
- **The invite gate:** the website is invite-only while `INVITE_CODE` is set, which includes `/docs` and `/changelog`.

## Releases

GitHub Actions builds every release: pushing a `v*` tag on `main` runs [.github/workflows/build.yml](.github/workflows/build.yml), which creates a draft only when the Linux, Windows and macOS builds all succeed. `/release` ([.claude/commands/release.md](.claude/commands/release.md)) prepares and pushes the tag, checks the run and the draft, and publishes on a yes.
