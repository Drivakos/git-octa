# Command line and links

Open repositories from a terminal, and from links.

## Open from the terminal

In an installed Git Octa, choose **Install Command Line Tool…** (the Git Octa
menu on macOS, File on Windows and Linux) once. Then, in a terminal:

```bash
git-octa .                # the repository this folder (or file) is in
git-octa ~/src/app        # any path; a running Git Octa opens it in a tab
```

The command goes in `/usr/local/bin` on macOS (it asks for an administrator
password if that folder isn't writable), `~/.local/bin` on Linux, and
`%LOCALAPPDATA%\git-octa\bin` on Windows, which is added to your PATH (open a
new terminal to pick it up). It holds the app's path, so run Install Command
Line Tool again if you move the app. To remove it, delete that file.

From a checkout, use the launcher in `bin/`:

```bash
bin/git-octa .            # the repository this folder (or file) is in
bin/git-octa ~/src/app    # any path; a running Git Octa opens it in a tab
```

On Windows, run `bin\git-octa.cmd .` (Command Prompt or PowerShell). Both
launchers run `bin/launch.js` with Node, which rebuilds the interface first if
anything in `src/` changed since the last build.

Links of the form `git-octa://open?path=<folder>` open a repository, and
`&commit=<sha>` or `&branch=<name>` select that commit or branch tip in the
graph. Installed builds register the `git-octa://` scheme. A link to a folder
Git Octa hasn't opened before asks first.

## Desktop launcher (Linux)

```bash
bin/install-desktop.sh              # adds "Git Octa" to the app menu
bin/install-desktop.sh --uninstall  # removes it
```

The menu entry runs `bin/git-octa`.
