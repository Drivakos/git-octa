<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/icon-light.png" />
    <img src="assets/icon.png" alt="Git Octa" width="112" />
  </picture>
</p>

<h1 align="center">Git Octa</h1>

<p align="center">
  A free desktop Git client with a clear commit graph, a real merge editor,<br />
  and safe Git access for your coding agents.
</p>

<p align="center">
  <a href="https://github.com/Drivakos/git-octa-releases/releases/latest"><img src="https://img.shields.io/github/v/release/Drivakos/git-octa-releases?label=release&color=7c5cff" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-555" alt="macOS, Windows and Linux" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea44f" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://github.com/Drivakos/git-octa-releases/releases/latest"><b>Download</b></a> ·
  <a href="https://gitocta.com/docs">User guide</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/graph-light.png" />
    <img src="docs/images/graph-dark.png" alt="The Git Octa window: branches on the left, the commit graph in the middle, staged and unstaged changes on the right" width="900" />
  </picture>
</p>

## Highlights

- **A graph you can read.** Lane-coloured branches and tags, avatars, ahead and behind counts, and Auto-Focus, which shows only the branch you're on, its upstream and its base.
- **Merge conflicts in the app.** A three-pane merge editor, take current or incoming per conflict or per line, and a warning before you merge when a branch would conflict with its target.
- **Everyday Git in one place.** Line and hunk staging, interactive rebase, cherry-pick, stashes, tags, worktrees, submodules, Git LFS, blame, file history, and undo and redo for commits, checkouts, branches and resets.
- **Pull requests and issues.** Review, comment, check status and merge pull requests from GitHub, GitLab, Bitbucket and Azure DevOps, and work with GitHub and GitLab issues, without leaving the app.
- **Built for coding agents.** Claude Code, Codex or any MCP client works through Git Octa, with permissions per repository, approval before anything is discarded or rewritten, and recovery points you can restore.
- **Private by design.** No account and no Git Octa server. Tokens and AI keys are stored encrypted with your OS keychain and go only to the service they belong to ([SECURITY.md](SECURITY.md)).

<p align="center">
  <img src="docs/images/merge-editor.png" alt="The merge editor: the current and incoming sides of a conflict above an editable output" width="900" />
</p>

## Download

Get the latest version from the [releases page](https://github.com/Drivakos/git-octa-releases/releases/latest). Every installer includes its own git, so you don't need to install git separately.

| OS | Installers | Updates in the app |
|---|---|---|
| macOS | `.dmg` or `.zip`, Apple Silicon and Intel | Yes |
| Windows | Installer (`.exe`), x64 and arm64 | Yes |
| | Portable `.zip`, x64 | Links to the new release |
| Linux | AppImage, `.deb`, `.rpm` (x64) | Yes |
| | `.tar.gz` (x64) | Links to the new release |

The macOS app is signed and notarized. The Windows installer isn't signed yet, so SmartScreen warns about an unknown publisher the first time (More info ▸ Run anyway).

## Git hosts

Connect accounts in Preferences ▸ Integrations. Each connection also answers git's HTTPS sign-in prompts for that host.

| Host | Sign in with | Pull requests | Issues |
|---|---|:-:|:-:|
| GitHub | Browser or personal access token | ✓ | ✓ |
| GitHub Enterprise Server | Personal access token | ✓ | ✓ |
| GitLab and GitLab Self-Managed | Personal access token | ✓ | ✓ |
| Bitbucket Cloud | Browser or API token | ✓ | |
| Bitbucket Data Center | HTTP access token | ✓ | |
| Azure DevOps | Personal access token | ✓ | |

Any other remote works over SSH or HTTPS with your SSH agent, your git credential helper or a prompt in the app. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) for scopes and setup.

## Coding agents

Preferences ▸ Coding Agents adds Git Octa to Claude Code or Codex in one click. Any other MCP client runs it as a stdio server, once **Install Command Line Tool…** (the Git Octa menu on macOS, File on Windows and Linux) has added the `git-octa` command:

```json
{
  "mcpServers": {
    "git-octa": { "command": "git-octa", "args": ["mcp"] }
  }
}
```

For each repository you choose what agents may do: read, change, use remotes, or discard and rewrite. Before an agent discards or rewrites anything, Git Octa asks you in its window and saves a recovery point first. Activity Log ▸ Agents lists every step an agent took.

## Documentation

- **[User guide](https://gitocta.com/docs)**: how to use the app, with screenshots
- **[Features](docs/FEATURES.md)**: everything Git Octa does, in one list
- **[Git hosts and private repositories](docs/INTEGRATIONS.md)**: signing in, token scopes and how each host differs
- **[Command line and links](docs/COMMAND-LINE.md)**: `git-octa .` from a terminal, and `git-octa://` links
- **[Development](docs/DEVELOPMENT.md)**: running from source, code layout and tests
- **[Building and releasing](docs/RELEASING.md)**: installers, signing and in-app updates

## Build from source

You need Node.js 24 or later and git.

```bash
npm install
npm start
```

`npm test` runs every suite, including the UI end-to-end tests. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers the rest.

## Contributing

Bug reports, fixes and ideas are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and please open an issue first for a large change.

## Support and security

- **Questions and feature requests:** <help@gitocta.com>, or Help ▸ Contact Support in the app, which fills in your version and OS.
- **Security problems:** report them privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## License

The code is [MIT licensed](LICENSE). The name Git Octa and the octopus logo are trademarks and aren't covered by that license, so forks are welcome under their own name and icon ([TRADEMARKS.md](TRADEMARKS.md)). Bundled third-party software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
