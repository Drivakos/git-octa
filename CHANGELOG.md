# Changelog

What's new in each Git Octa release, written for the people who use it.

Add your change under **Unreleased** in the same pull request, in plain words
about what the user sees. `npm version` turns Unreleased into the new
version's section and copies the changelog to the website
(`scripts/changelog.mjs`). The same text becomes the release notes.

The changelog is public, so describe the outcome, never the code: no file
names, function names or commit hashes. Write security fixes as "Security
improvements." with no details. `scripts/changelog.mjs` refuses entries that
look like code or describe a vulnerability.

Each version uses up to four headings: New, Improved, Fixed and Security.

## Unreleased

### Improved

- Git Octa is now released from its main GitHub repository. Help ▸ View Release Notes and the Release notes link under Resources open the releases there, and updates keep coming in the app as before.

### Fixed

- In a narrow commit panel, the Regroup commit with AI button now shortens its label instead of running past the edge.
- Cancelling a fetch, pull or push, or a commit stuck in a hook, no longer sometimes leaves its SSH connection or hook running in the background.

## 0.12.2 - 2026-11-28

### Fixed

- On macOS, with Background transparency on, the window again has its close, minimize and full screen buttons, at the start of the tab bar, and you can move it by dragging the tab bar's empty space and resize it from its edges.

## 0.12.1 - 2026-11-28

### New

- Preferences ▸ UI Customization ▸ Background transparency lets your desktop show through the window's background, like a terminal, while text, menus and dialogs stay solid. Turning it on or off takes a relaunch; changing the amount applies right away. It's available on macOS and Linux (where your desktop needs compositing). It isn't on Windows yet, because there a window can only be see-through without the standard Windows title bar, and we'd rather keep that title bar.

### Fixed

- On Windows, pull request template names use forward slashes, as on GitHub, not backslashes.

## 0.11.0 - 2026-11-13

### New

- Activity Log ▸ Agents lists every step coding agents took through Git Octa, in any repository: which agent, what it did and the git commands it ran, including the steps it wasn't allowed to take. Unlike the rest of the Activity Log, it's kept across restarts. Steps that only read show with Show read-only tools.

### Improved

- Interface preferences, such as the theme, columns, panel sizes and open tabs, are now saved in Git Octa's settings file with all its other settings. Yours are carried over the first time you start this version.
- When a new version of Git Octa is out, a notification says so each time you start the app, with a button to update. Closing it hides it until the next start; Don't show again stops it for that version, and the next version shows it again. The status bar still shows the update either way. With system notifications on, it also shows on your desktop while Git Octa is in the background.

### Fixed

- A pull request's right-click menu now says Checkout for a branch of the repository itself, instead of always offering to add a remote first. Pull requests from forks still offer to add the fork as a remote.
- Removing a locked worktree now asks whether to remove it anyway, instead of only showing git's error.
- Line history now names the file as it was at each commit when an earlier name had a tab, quote or backslash in it, instead of showing the current name.
- The merge editor no longer drops lines when a conflicted file also has a conflict marker that is never closed, such as a line starting with `<<<<<<<` in a document. Those lines are now kept as they are.
- When you took a while to allow a coding agent to delete a branch, tag or stash, and it changed in the meantime, the agent could delete the changed one, or a different stash. Now nothing is deleted when a branch or tag changed, and the stash you were asked about is the one that goes.
- Deleting a remote branch that was already deleted on the server, for example when its pull request was merged, no longer fails. The branch is removed from the Remote section instead.

### Security

- Security improvements.

## 0.10.0 - 2026-11-05

### New

- Coding agents can now also fetch, pull and push, in the repositories where you turn on Preferences ▸ Coding Agents ▸ Let coding agents use remotes. They use the logins git finds on its own and are never asked for a password.
- Coding agents can also discard changes, reset, amend, rebase, abort a merge or rebase, and delete branches, tags and stashes, where you turn on Let coding agents discard and rewrite. With both turned on, they can force push, but only over commits that were on the branch before. Before each of these, Git Octa asks you in its window, Allow or Don't Allow, then saves a recovery point with every file as it was, untracked ones included. While Git Octa is closed, agents can't do these. To let agents go ahead without asking, turn off Preferences ▸ Coding Agents ▸ Ask before agents discard or rewrite.
- Recovery points now show in the left panel, under Stashes. Select one to see which of your files have changed or gone since, and to bring back single files, every file, or the branch itself the way it was before the agent acted. You can also start a branch from a commit it removed, or delete the point. Restoring first saves your current files as another recovery point, so you can change your mind.
- Agents can use Git Octa to keep recovery points: before risky work, an agent can save one of your files and its commit without changing anything, and you can go back to it from the left panel.
- Recovery points stay until you delete them. To clean up, right-click Recovery Points in the left panel, click Clean Up… on a recovery point, or use Clean Up Recovery Points in the command palette. It says how much space they take, and deletes the ones older than 30 days or all of them.
- Preferences ▸ Coding Agents adds Git Octa to Claude Code or Codex in one click, for every folder. It installs the git-octa command first if it's missing or out of date. For any other agent, it shows the command to copy.
- The start page has a Coding agents card, which says how many repositories agents can use and opens their settings.
- Set Up Coding Agents in the command palette.

- Agents and scripts without MCP support can use Git Octa from a terminal: `git-octa --json status`, `git-octa --json log --limit 20` and the other tools print JSON, with the same permissions as in Preferences ▸ Coding Agents. `git-octa --json` lists them. If your git-octa command is older than this, running `git-octa --json` opens Git Octa and offers to update the command, instead of trying to open its words as repositories.

- Copy context for AI chat, in the menu of the uncommitted changes row and in the command palette, copies the branch, how far it is ahead or behind, the last ten commits and your uncommitted changes as one block to paste into any AI chat. New files are listed by name, without their contents.

- The left panel has a Reflog section: everywhere your branch pointed, newest first, in plain words. Commits that are on no branch any more, after a reset or a deleted branch, are marked, and selecting one shows its changes with Create Branch to keep it. Right-click an entry to check it out, reset to it or show it in the graph.

- New Agent Task, in the command palette, starts Claude Code or Codex on a task in a worktree of its own, on a new branch, so your working copy stays as it is. The agent opens in a terminal with your task as its first prompt. The worktree shows which agent works there, in the left panel and on its uncommitted changes row. To start an agent in a worktree you already have, right-click it in the Worktrees section and choose Start a coding agent here.

- Commit search (Ctrl+F) can also search by Changes, to find the commits that added or removed a line with your text, or by Path, to find the commits that changed a file or folder by name, even one that no longer exists. Search Commits by Changes and Search Commits by Path are also in the command palette.

- Line history: in Blame, click a line number (Shift-click to pick a range), then Show History of These Lines. History lists only the commits that changed those lines, following them when they moved or the file was renamed, with just their part of each diff. Coding agents can ask for it too.

- Bisect, to find the commit that brought in a bug: right-click a commit that works and choose Bisect: find a bug that came in after this commit, or use Start Bisect in the command palette. Git Octa checks out the commit halfway between; test it and click Good, Bad or Skip in the bar above the graph, until it names the first bad commit. Stop Bisecting takes you back to your branch. While bisecting, any commit's menu can mark it too.

### Improved

- Coding Agents is now one of the main Preferences pages, so you can set up your agents before opening a repository. It also lists every repository agents can use and what they may do there.
- The start page and the About box now describe Git Octa the same way.

### Fixed

- Setting up Claude Code from Preferences ▸ Coding Agents now adds Git Octa for every folder. The command it showed before added it only for the folder you ran it in.
- In the conflict warning, the two branch names no longer run into each other when the sentence wraps them onto consecutive lines.
- A commit that names the same co-author more than once, as squashed commits often do, now shows them once.
- A profile picture that fails to load, for example when the network drops for a moment, is tried again later instead of showing initials until you restart Git Octa.

### Security

- Security improvements.

## 0.9.0 - 2026-11-02

### New

- Find a file with Ctrl+P (⌘P on a Mac): type part of its name or path, then open its history, blame or changes, edit it, or open it. Also in the File menu as Find File.
- Apply Patch, in the File menu and the command palette, opens a .patch or .diff file. A patch saved from commits can be added as commits, keeping their authors and messages; any other patch goes into the working copy, staged if you like. Undo takes it back out, and a patch that doesn't fit changes nothing.
- A branch checked out in another worktree shows a tree mark next to it in the left panel and on its graph label. Click the mark, or double-click the branch, to open that worktree. Its right-click menu offers Open the worktree in place of Checkout.
- Error reports, off unless you turn them on in Preferences ▸ Privacy. An error Git Octa can't explain, such as a fetch or push that fails on the network, can then be sent to the Git Octa team, either after you've seen exactly what the report holds and why, or straight away, as you choose. Reports never include repository names or paths, branch or file names, code, passwords or tokens.
- Help ▸ Report a Problem sends a report you write yourself, after showing you what it holds. Errors are also kept in a log on your computer: Preferences ▸ Privacy ▸ Open Logs Folder.

### Improved

- Spinners have gone from the places where something is working on its own. The status bar shows three dots on its line, and everywhere else a thin bar runs along the edge of whatever is loading: under the command palette's search box, across the line that reports a bulk fetch, beside a row that is still being checked. The button you press still spins while it works.
- A branch that would conflict breathes its warning three times and then holds still, a branch that merges cleanly draws its tick once and rests, an update waiting to be installed shows its arrow landing, the count on the Push button rolls up when it changes instead of flicking over, and a command that fails or succeeds leads its message with a mark you can read at a glance.
- Empty screens now say what has happened and draw a small picture of what belongs there: the new-tab page when you have no repositories open yet, the graph before the first commit, and a search that finds nothing, in the command palette as well as on the new-tab page. Each one leads with a short heading, so a search with no results reads as “No results found” rather than a stray line of grey text. They settle once and stay still, and hold steady if you have asked your system to reduce motion.
- While an update downloads, the status bar draws a ring that fills as it goes, so you can see how far along it is without reading the number.
- The repository and branch names at the top left use the free space in the toolbar, so long branch names show in full on wider windows instead of being cut short.
- With the graph's SHA column turned on, click a commit's SHA to copy it.

### Fixed

- On the graph's "Work in progress" row, the right arrow now steps into its changed files as it does on commits: the up and down arrows move through the unstaged and staged files, the right arrow opens and closes a file's changes, and the left arrow goes back to the graph.
- Fetch, pull and push no longer fail with "could not read Username" when Git Octa has been open for a few days. Your system clears out old temporary files, and that used to take away the way Git Octa answers login prompts until you restarted the app.

## 0.8.8 - 2026-10-26

### New

- After an update, Git Octa says which version it has just updated to, with What's new, which opens that version's entry on the changelog at gitocta.com.

### Improved

- Inline View, File View and Blame now open large files at once. A file of tens of thousands of lines used to hold up the window for a moment; its lines now appear as you scroll to them.
- A diff too large to show straight away now says how large it is, with a button to show it anyway, and in Inline View one to show only the changes. A file too large to show offers to open it in your editor.
- Refreshing a repository with a long history does less work when little has changed, so switching back to Git Octa stays smooth with Show All Commits on.
- On Linux, opening a large repository, above all one with many Git LFS files or submodules, no longer holds up the window, and Git Octa leaves more of the system's file-watching limit to your editor and other tools.

### Fixed

- If a panel such as a pull request, an issue or Preferences can't be shown, Git Octa now says so in its place, with Try Again, Reload Window and Close, instead of leaving the window empty.
- If Git Octa's window stops working or stops responding, Git Octa now offers to reload it, and your open tabs come back.
- Switching to another tab while an action is still running, such as Commit and Push held up by a slow commit hook, no longer carries the rest of that action over to the other tab's repository. The push, the reapplied changes after a checkout, and the undo history all stay with the repository the action started in.
- Switching to another tab and quickly back no longer shows the other repository's commits and changes in the first tab until its next refresh.
- Selecting a binary file of hundreds of megabytes in a diff no longer brings up an error and leaves the preview loading. Its size shows instead.

### Security

- Security improvements.

## 0.8.7 - 2026-10-25

### New

- The repository's path in the status bar now opens in your file manager: click any folder in it, the repository or one above it, to open that folder. Right-click a folder to copy its path, or use the copy button next to the path to copy the whole path.

### Improved

- The light logo now has the same shading as the dark one, lit from the top, so the two look alike apart from their colours.
- Coding agents that show icons for their connectors now show Git Octa's logo next to it, in the version that suits their light or dark look.
- While something loads, such as a repository, a diff, a pull request or your hosted repositories, Git Octa now shows placeholders laid out exactly like what's coming, such as the graph's columns, a pull request's fields or your connected account's card, instead of the word "Loading", and every running action uses the same spinner. With reduced motion turned on in your system, the placeholders stay still.
- Branch folders in the left panel now show an arrow, so it's clear they fold and unfold with a click.
- In Preferences ▸ AI, a saved API key now shows as dots in its field instead of the word "Saved".
- Switching to a tab you've already opened, with a click or Ctrl+Tab, now shows its repository, pull requests, issues and conflict warning straight away and updates them in the background, instead of loading everything again. A small spinner next to the repository's path in the status bar shows while it updates.
- While a repository opens, the branch name and the conflict warning in the toolbar show placeholders instead of "no commits" or nothing.
- Every dropdown's arrow now sits a little in from its right edge instead of touching the border.
- In Preferences, a checkbox's description now sits on the same line as the checkbox, beside it, instead of on the line below.
- Undo now also works after a merge, a pull, a cherry-pick, a revert or a rebase, and after deleting a stash or a tag. Undo puts the branch back where it was and keeps your uncommitted changes.
- Cherry pick and Rebase onto are no longer offered on commits the branch already has. Cherry-picking changes the branch already has now says so, instead of leaving a cherry-pick in progress with nothing to commit.
- In dialogs with several choices, Enter now picks the safe one, never a destructive one.
- Clearer wording in a few places: a commit's signature details now say plainly whether the signature is good, bad, expired or can't be checked, and the messages about unsaved edits before staging, an invalid clone date, creating a GPG key without a name and email, and pull request checks that are still running are easier to read.
- More wording made clearer: cherry picking or reverting now asks whether to commit the result or only stage it, the detached HEAD warning explains how to keep your commits, and some menu items have shorter names, such as File ▸ Recent Repositories, File ▸ Open in Code Editor and Help ▸ User Guide. The conflict editor, image diffs, pull request filters, sparse checkout and GPG key messages read more plainly too.
- Common git errors are now explained in plain words, with a button that fixes them: a leftover lock file (Remove lock), a folder git doesn't trust (Trust this folder), a rejected SSH key or login (opens the right settings), a pull that can't fast-forward (Pull with merge) and files that would be overwritten (Stash changes). Git's own message is under Show details.
- During a merge or rebase that stopped on conflicts, the panel now says how many files with your uncommitted changes were set aside, and that they come back when you finish or abort.
- A merge, rebase, cherry-pick or revert that stops on conflicts no longer also shows a red error: the conflict banner and panel already say what happened.
- Background fetch is now on by default for new installs, every 10 minutes, so ahead and behind counts and conflict warnings stay current. You can change it in Preferences ▸ General.
- Git Octa now checks for updates at launch and then every 4 hours, instead of every minute.
- On macOS, keyboard shortcuts now show as the Mac writes them (⇧⌘P, ⌥⌘1) everywhere: the start page, the command palette, menus, tooltips and the shortcuts list. The Ctrl+Alt+F filter shortcuts now also work with ⌥⌘F.
- The command palette can now do much more: pull with each pull mode, rebase onto a branch, rename, delete or set the upstream of a branch, start a pull request, amend the last commit, edit its message, and copy the SHA of, reset to, revert or cherry-pick the selected commit.
- Clearer labels: "Create annotated tag…", "Interactive rebase: the 2 commits after this one", "Copy commit SHA", "Open Repository", and the commit button says "Commit Merge" for the whole of a merge.
- The start page's AI card now lists every service you can use.
- In small windows the side panels make room for the graph, so commit messages stay readable, and the commit button stays above the status bar.
- In the merge editor, the result now has line numbers, conflict marker lines stand out, and a note counts the ones left.
- Git Octa works better from the keyboard and with screen readers. Tab reaches the rows of the left panel, the file lists and the repository tabs; Enter opens them and Shift+F10 or the menu key opens their menu. Menus move with the arrow keys, dialogs keep the focus until they close and then give it back, and keyboard focus is always visible. Lists, tabs, dialogs, menus and notifications are announced as such.
- Every Preferences page now shows placeholders laid out like the page while its settings load, with the setting names already in place, instead of a blank page or a spinner, so nothing jumps when the values arrive. Preferences itself shows its sections straight away the first time it opens.

### Fixed

- Long branch and repository names in the toolbar now end with "…" instead of being cut off mid-letter, the arrow beside them stays visible, and hovering the branch shows its full name.
- When a push is rejected because the remote branch has commits you don't have, the dialog now offers Pull and push, and Enter picks it. Force push is still there, but is no longer what Enter does.
- Undo right after finishing a conflicted merge, cherry-pick or revert now undoes the whole operation. Before, it left a half-finished merge whose commit, once made again, no longer counted as a merge.
- Git Octa no longer commits under a name and email that git made up from your computer's account. When none is set, it asks for them before the first commit and saves them to your profile, and the start page shows a reminder until they're set.
- In Preferences ▸ AI, an API key saved right after changing the URL could look as if it hadn't been saved.
- The macOS app now includes the license notices of Electron and Chromium, like the Windows and Linux apps. Each release now also offers the source code of the bundled git for download, next to the installers.

### Security

- Security improvements.

## 0.8.6 - 2026-10-24

### New

- Coding agents such as Claude Code and Codex can read your repositories through Git Octa: status, history, diffs, blame and conflicts, even while the app is closed. Turn it on for each repository in Preferences ▸ Coding Agents, then add `git-octa mcp` to your agent. If you installed the command line tool before, install it again to get this.
- Coding agents can also stage (whole files or single lines), commit, create and switch branches, stash and add worktrees, in the repositories where you turn on Preferences ▸ Coding Agents ▸ Let coding agents change this repository. They still can't discard changes, rewrite or delete history, or push.
- Preferences ▸ AI adds DeepSeek, Mistral, xAI Grok, Groq and OpenRouter as providers, each ready to use with your own key.

### Improved

- The model list in Preferences ▸ AI now comes from the provider itself. It loads when you open the page and refreshes whenever you change the provider, its URL or its key, so you always see the models your key can actually use.

### Fixed

- Checkboxes in Preferences now line up with the middle of their labels instead of sitting slightly low.

## 0.8.5 - 2026-10-23

### New

- Open a repository from your terminal: Install Command Line Tool in the Git Octa menu (File on Windows and Linux) adds a `git-octa` command, so `git-octa .` opens the folder you're in.
- The clone dialog remembers the folders you recently cloned into.

### Fixed

- Pushing and pulling use the GitHub account you connected in Git Octa before any other saved sign-in.
- Starting Git Octa from the command line works on macOS, Windows and Linux.

## 0.8.4 - 2026-10-23

### Improved

- Git Octa starts faster and stays responsive while git works in the background.

### Security

- Security improvements.

## 0.8.3 - 2026-10-23

### New

- Resize the side panels and the graph's columns by dragging their edges.
- Open repositories from the command line and from git-octa:// links.

### Improved

- Git Octa checks for a new version every minute instead of only at launch.

## 0.8.2 - 2026-10-23

### Improved

- Updates now come from a public download location, so every installed copy can find them. Versions 0.8.1 and earlier need one manual install of this version.

## 0.8.1 - 2026-10-23

### Fixed

- Your GitHub sign-in renews itself instead of expiring.
- The arrow keys step into a search result's changed files.

## 0.8.0 - 2026-10-19

### New

- Install new versions from inside the app: the status bar offers the update, and nothing downloads until you click it.
- Tab groups: name and color a set of tabs, and collapse the group when you don't need it.
- Use the arrow keys to step from a commit into its changed files and through their diffs.
- The status bar has buttons for the Activity Log and the keyboard shortcuts.

### Fixed

- Git Octa explains when a GitHub organization blocks it from your repositories.
- Git Octa tells you when installing an update fails.

## 0.7.0 - 2026-10-18

### New

- Connect GitLab, GitLab Self-Managed, Azure DevOps and GitHub Enterprise Server, each with its own page in Preferences ▸ Integrations.
- Search Preferences.
- Undo brings discarded changes back.
- Step through commit search results with the Up and Down arrows.
- Pick your signing key from a list in the Commit Signing dialog.
- Cancel a commit, merge or rebase that a git hook is holding up.

### Improved

- Faster status and settings, especially in large repositories.
- Routine successes show in the status bar instead of in pop-ups.

### Fixed

- Repositories that use SHA-256 work with blame and merges.
- Force pushes only overwrite the commit you saw.
- Popping a stash only ever pops the one Git Octa made.

### Security

- Security improvements.

## 0.6.0 - 2026-10-18

### New

- Bitbucket Cloud and Bitbucket Data Center: clone, create repositories and add SSH keys.
- Clone from, add SSH keys to and create repositories on GitHub.
- Help ▸ Check for Updates.
- Cancel network commands, and slow background fetches time out.

### Improved

- Faster refreshes when only staged files change.

## 0.5.0 - 2026-10-17

### New

- Git Octa comes with its own git, so you don't need to install one.
- Connect to GitHub with one click.
- Resize the sidebar's sections by dragging them.

## 0.4.0 - 2026-10-14

### New

- Git LFS: fetch, push, check out and prune, and edit .gitattributes.
- Worktrees: lock, unlock, prune, open in a new tab, and remove along with their branch.
- A submodule panel with status, URL and commit, and ways to discard or delete.
- Clone a single branch, or only history since a date.
- Create a repository from a template, and on GitHub at the same time.
- Smart branch visibility in the graph.

## 0.3.0 - 2026-10-14

### New

- A menu bar with File, Edit, View and Help.
- Syntax highlighting in diffs, and revert a single hunk.
- A changes column and a compact layout in the graph.
- A new logo with a light variant.

## 0.2.0 - 2026-10-14

### New

- Drag a branch or tag label onto another to merge or rebase.
- Merge into other branches, and rebase selected commits.
- Tags, file history, search, submodules and pinned repositories.
- Sign in to GitHub in your browser.
- The commit panel shows co-authors and the committer.
- A new app icon.

## 0.1.0 - 2026-10-13

### New

- The first release: a commit graph, staging by file, hunk or line, branches, remotes, stashes, tags and a three-way merge editor.
- Interactive rebase, cherry-pick, revert, squash and reorder commits.
- Git flow, Git LFS, sparse checkout, submodules, worktrees and shallow clones.
- Signed commits and tags with GPG or SSH keys.
- AI commit and stash messages with your own API key.
- GitHub pull requests and issues in the sidebar.
- A command palette, keyboard shortcuts, and dark and light themes.
