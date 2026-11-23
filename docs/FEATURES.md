# Features

Everything Git Octa does, in one list. The user guide, with screenshots, is at <https://gitocta.com/docs>.

The window has repo tabs, a toolbar with `repository › branch` pickers and
Undo / Redo / Pull / Push / Branch / Stash / Pop / Terminal / Search, the branch
panel on the left, the commit graph in the middle and the commit panel on the
right.

- Tabs: several repositories open at once; tabs are restored on restart (Ctrl+T new tab)
- Tab groups: right-click a tab › Add tab to group; name and colour the group, click its label to collapse it, drag tabs in and out, or drop one tab on the middle of another to group them (restored on restart)
- Open, clone (HTTPS or SSH, public or private; shallow by depth or date, one
  branch, sparse, extra `git clone` flags) and init repositories; recent list.
  Clone also lists the repositories of your connected GitHub, GitLab,
  Bitbucket and Azure DevOps accounts, with a search. Init picks the default
  branch, a .gitignore template and a license (both from GitHub's templates)
  and makes the first commit; it can also create the repository on GitHub,
  GitLab (in your namespace or a group), Bitbucket (in a workspace and
  project), Bitbucket Data Center or Azure DevOps (in a project), clone it and
  push that commit
- Commit graph: lane-coloured branch/tag labels joined to their commit, avatar
  nodes, a "Work in progress" node linked to HEAD, optional Author / Changes / Date / SHA
  columns, a compact graph column and layout. Hovering a branch label dims the
  other branches' rows; a commit without labels shows its branch's label, faded,
  while hovered or selected. Auto-Focus Branches shows only the checked-out
  branch, its upstream and the branch it is based on, and follows you as you
  switch
- Commit search (Ctrl+F) by message, author or SHA; step through matches with ↑/↓ or Enter/Shift+Enter
- Working copy: unstaged / staged lists (Path or Tree view), stage / unstage /
  discard per file or per hunk, stage all, discard all, commit with summary
  counter, amend
- Diffs: Hunk, Inline (whole file) and Split views with changed-word
  highlighting, next/previous change, word wrap, Open File
- Blame (who changed each line) and file History (every commit touching a file)
- Click the HEAD commit's message to reword it; "Push after committing" option
- Right-click menus with Reset ▸ Soft / Mixed / Hard,
  Rebase onto, Fast-forward, Set Upstream, Save as a patch
- Branches are created and renamed inline in the graph's branch column
- Conflicts: "Merging X into Y" view, Take current / Take incoming, Mark
  resolved / Mark all resolved, in-app merge editor, abort; rebase continue
- GitHub profile pictures for commit authors and co-authors: noreply emails
  map directly; in repositories with a github.com remote, other emails use
  GitHub's email avatar URL (no API request). Optional Gravatar fallback (Preferences ▸ UI
  Customization; off by default because it sends hashed author emails to
  gravatar.com)
- Undo / Redo (Ctrl+Z / Ctrl+Shift+Z) for commit, amend, checkout, branch
  create / rename / delete and reset
- Branches: create anywhere, checkout (local, remote, detached) with
  "Stash & Checkout" when local changes are in the way, rename, delete, merge
- Remotes: fetch all, pull (fast-forward if possible / fast-forward only /
  rebase), push (sets upstream on first push, offers force-with-lease when
  rejected), add / remove remotes, delete remote branches. A push, pull or
  fetch that hangs (say, on ssh) can be cancelled from the status bar;
  background fetches stop after 5 minutes
- Stashes: stash (incl. untracked), apply, pop, delete, view contents
- Git LFS: track a file, an extension or a folder from the file menu, or a
  pattern; fetch, pull, push, checkout and prune from the LFS section, which
  also opens .gitattributes in the editor
- Submodules: add, initialize, update, open; a panel with the submodule's
  state (in sync, out of sync, uncommitted changes, not initialized), its
  URL, Commit Changes, Discard Changes in Submodule and Delete
- Name your work on the graph's "Work in progress" row (it is also the commit summary):
  Stash uses that name in one click and Pop / Apply put it back. Click a
  stash's message to reword it in place
- Conflict warnings: an indicator next to the branch picker checks, in
  memory (`git merge-tree`), whether the branch would conflict with its
  target. The target is where the branch was created from, git's
  `%(is-base)` guess, or the upstream for main. Its popover offers Rebase /
  Merge now, target branch rules and per-repository opt-out
- Branch labels show ahead / behind their upstream; double-click pulls or pushes
- Tags: create (lightweight or annotated), push, delete
- Commit actions: cherry-pick, revert, reset soft / mixed / hard, copy SHA
- Conflicts: take current / take incoming, edit in place, abort
- Terminal button opens your terminal in the repository; zoom (Ctrl+= / Ctrl+-)
- Dark and Light themes (or follow the system)
- Dashboard on a new tab: Open / Clone / Create, Favorite and Recent
  repositories with each one's branch, ahead / behind and uncommitted changes,
  Fetch all and Pull all
- Preferences (gear or Ctrl+,):
  - General: auto-prune, submodules, `.orig` files, how many commits to load
  - Profiles: author identities to switch between, kept in `~/.gitconfig` or not
  - SSH: the local agent or a chosen / generated key pair, and adding its
    public key to your GitHub, GitHub Enterprise Server, GitLab, Bitbucket or
    Bitbucket Data Center account
  - Integrations: a page per host (GitHub, GitHub Enterprise Server, GitLab, GitLab Self-Managed,
    Bitbucket, Bitbucket Data Center, Azure DevOps) with the connected
    account, its sign-in or token, and its SSH key
  - AI, External Tools (merge, diff, editor, terminal), Notifications
  - UI Customization: dates, toolbar labels, columns, notifications position
  - Commit Signing, Editor (font, line numbers, line endings) and
    Experimental (which git executable to run)
  - Per repository: Encoding, Gitflow, Git Hooks, Commit (template, squash
    merges), Conflict Warnings, LFS and Sparse Checkout
- External diff tool for any change: file menus or Ctrl+D
- AI commit and stash messages with your own API key: OpenAI, Anthropic,
  Google Gemini, Azure OpenAI, Ollama or any OpenAI-compatible URL. Requests
  go straight from the app to the provider; the key is encrypted with the OS
  keychain. Click the sparkles in the commit box
- Coding agents (Claude Code, Codex or any MCP client) work with repositories
  through `git-octa mcp`. Preferences ▸ Coding Agents adds Git Octa to Claude
  Code or Codex in one click (installing the `git-octa` command if needed) and
  sets, per repository, whether agents may read, change, use remotes, or
  discard and rewrite. Agents can use it to keep recovery points
  (`save_recovery_point`), and before anything is discarded or rewritten Git
  Octa asks you in its window (Ask before agents discard or rewrite, on by
  default; agents can't discard or rewrite while the app is closed) and saves
  a recovery point. Points stay until you delete them; the left panel's
  Recovery Points restore files, put the branch back, or clean up the old
  ones (the app asks over a local socket, `electron/agent-approval.js`)
- Command palette (Ctrl+Shift+P) and keyboard shortcuts; Ctrl+/ lists them
- Updates from inside the app: the status bar offers a new release, downloads
  it and restarts into it (see [Updates](RELEASING.md#updates))
- Pull requests from GitHub, GitLab (merge requests), Bitbucket (Cloud and
  Data Center) and Azure DevOps, and GitHub and GitLab issues, in the left
  panel, with saved filters, pull request and issue views (checks, reviews,
  comments, merge) and Create Pull Request. See [GitHub](INTEGRATIONS.md#github),
  [GitLab](INTEGRATIONS.md#gitlab), [Bitbucket](INTEGRATIONS.md#bitbucket) and [Azure DevOps](INTEGRATIONS.md#azure-devops)

