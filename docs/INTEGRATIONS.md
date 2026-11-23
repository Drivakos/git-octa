# Git hosts and private repositories

How Git Octa signs in to GitHub, GitLab, Bitbucket and Azure DevOps, what each host's pull requests and issues look like, and how private repositories are handled.

## Private repositories

Nothing special is needed. When git or ssh needs a username, token, password,
or key passphrase, the app shows a prompt (`electron/askpass*.js`). To avoid
being asked every time for HTTPS remotes, configure a credential helper, e.g.:

```bash
git config --global credential.helper libsecret   # or: store, cache
```

## GitHub

Preferences ▸ Integrations connects a GitHub account. It is used for the Pull
Requests and GitHub Issues sections and, when git asks for a github.com
username or password over HTTPS, it answers with the connected token instead
of showing a prompt. Git Octa talks to GitHub directly; there is no Git Octa
server.

- **Connect to GitHub** signs in through the browser:
  GitHub asks you to authorize Git Octa, then sends the browser back to
  the app, which comes to the front connected. Builds without a client
  secret use GitHub's device flow instead: the app shows a code to enter on
  github.com/login/device and waits while you approve it. The sign-in asks
  for `offline_access`, so GitHub gives an 8-hour token with a refresh
  token (valid for six months). Git Octa renews the token before it
  expires, and once more when GitHub turns it down, without asking. Only
  when the refresh token no longer works does Integrations say to connect
  again.
- **Personal access token**: paste one instead (classic with the `repo`
  scope, or fine-grained with pull request and issue access). Preferences ▸
  SSH ▸ Add to GitHub also needs `write:public_key`, which Connect to GitHub
  asks for.
- Without either, `GITHUB_TOKEN` / `GH_TOKEN` or your GitHub CLI login is
  used for the API only, never for git.

### Setting up "Connect to GitHub"

Browser sign-in needs a GitHub OAuth app. Git Octa has no server, so the
app exchanges the code for a token itself.

1. Create an OAuth app at <https://github.com/settings/applications/new>.
   Set the **Authorization callback URL** to `http://127.0.0.1/callback`
   (GitHub accepts any port on a loopback address, and Git Octa picks a
   free one each time).
2. Tick **Enable Device Flow** too, for the fallback, and register it.
3. Copy its **Client ID**, and generate a **client secret** for the browser
   flow. Start the app with them:

   ```bash
   GITOCTA_GITHUB_CLIENT_ID=<client id> GITOCTA_GITHUB_CLIENT_SECRET=<client secret> npm start
   ```

   or set them as `CLIENT_ID` and `CLIENT_SECRET` in `electron/hosting/github.js`.

The client ID is public. GitHub still requires the secret to finish a
browser sign-in, even with PKCE, and anything shipped in a desktop app can
be read out of it; the GitHub CLI ships its own the same way. The secret
alone can't sign anyone in (the user still authorizes in the browser, and
the code is bound to that sign-in by PKCE), but someone could make another
app that looks like yours. Leave the secret out to keep it private: sign-in
then uses the device flow.

Without a client ID the Connect to GitHub button is disabled and a pasted
token is the way in.

### GitHub Enterprise Server

Preferences ▸ Integrations ▸ GitHub Enterprise Server connects one server of
your own. Enter its address (e.g. `https://github.example.com`) and a
personal access token (Settings ▸ Developer settings) with the `repo`,
`read:org`, `workflow` and `write:public_key` scopes. Git Octa calls its REST
API at `<address>/api/v3`.

- Remotes on that host are recognized over HTTPS (on the same port) and SSH,
  and get the same Pull Requests and GitHub Issues sections, Clone list,
  Init and Preferences ▸ SSH ▸ Add to GitHub Enterprise Server as github.com.
- The saved token answers git's HTTPS prompts for that host.
- There is no browser sign-in, and the environment and GitHub CLI tokens
  aren't used for it.
- Pictures from the server aren't shown (the app only loads images from
  known hosts); people show an initial instead.

## Bitbucket

Preferences ▸ Integrations also connects Bitbucket Cloud (bitbucket.org) and
one Bitbucket Data Center server. Their remotes get the same Pull Requests
section, pull request view and Create Pull Request panel as GitHub's, and
the saved credentials answer git's HTTPS prompts for that host. There is no
Issues section: Bitbucket Cloud removed its issue tracker and its API in
August 2026, and Data Center has no issues of its own (both use Jira).

What differs from GitHub:

- Pull requests have no labels or assignees, so those fields and the
  "Assigned To Me" filter don't show. Saved filters use `@me`, which means
  your account on each remote's own host.
- "Close" is "Decline". Bitbucket Cloud can't reopen a declined pull
  request; Data Center can.
- Merge methods are the ones the target branch (Cloud) or repository (Data
  Center) allows: merge commit, squash, rebase or fast-forward.
- Data Center lists changed files without line counts, and shows its merge
  checks (approvals, builds, tasks) above the merge button.

### Bitbucket Cloud

- **API token**: create one at
  <https://id.atlassian.com/manage-profile/security/api-tokens> ("Create API
  token with scopes", app Bitbucket) with `read:user:bitbucket`,
  `read:workspace:bitbucket`, `read:project:bitbucket`,
  `read:repository:bitbucket`, `write:repository:bitbucket`,
  `admin:repository:bitbucket` (creating repositories from Init),
  `read:pullrequest:bitbucket`, `write:pullrequest:bitbucket`,
  `read:ssh-key:bitbucket` and `write:ssh-key:bitbucket` (Preferences ▸ SSH ▸
  Add to Bitbucket). Enter it with your Atlassian account's email: the REST
  API takes email and token, and git takes the token with the username
  `x-bitbucket-api-token-auth`.
- **Connect to Bitbucket** signs in through the browser with Git Octa's
  OAuth client. Access tokens last two hours; Git Octa refreshes them.

### Using your own OAuth client

Builds ship with Git Octa's client. To use your own (a fork, or a different
name on Bitbucket's consent screen):

1. In a Bitbucket workspace you administer, open Workspace settings ▸ Apps
   and features ▸ OAuth clients ▸ Create OAuth client.
2. Under **Authorization**, tick Authorization code (refresh tokens come with
   it) and add one callback URL: `http://127.0.0.1:47290/callback`. Git Octa
   sends no `redirect_uri`, so Bitbucket uses that URL, and the port is fixed
   (`GITOCTA_BITBUCKET_CALLBACK_PORT` changes it).
3. Under **Scopes**, tick Account read and write (write adds SSH keys),
   Workspace membership read, Projects read, Repositories admin (creating
   repositories from Init) and Pull requests write. Bitbucket Cloud has no
   issues API any more, so leave Issues off.
4. Start the app with its key and secret:

   ```bash
   GITOCTA_BITBUCKET_CLIENT_ID=<key> GITOCTA_BITBUCKET_CLIENT_SECRET=<secret> npm start
   ```

   or set them as `CLIENT_ID` and `CLIENT_SECRET` in `electron/hosting/bitbucket.js`.

Bitbucket needs the secret for every token request, so the button stays off
without one. As with GitHub, a secret shipped in a desktop app can be read out
of it.

**TODO: PKCE.** The sign-in sends no PKCE `code_challenge` yet. Bitbucket
Cloud's documentation doesn't say whether it supports PKCE (only Data Center's
does), and the only way to check is a real sign-in: send a `code_challenge`
(S256) with the authorize request, then confirm the token request fails with a
wrong `code_verifier` and succeeds with the right one. Add it once that's
confirmed. Until then, a process that takes port 47290 first can't catch the
code: Connect fails with "Port 47290 is in use" before the browser opens.

### Bitbucket Data Center

Enter the server's address (with its context path, if any, e.g.
`https://git.example.com/bitbucket`), your username and an HTTP access token
(Bitbucket profile ▸ Manage account ▸ HTTP access tokens) with Project read
and Repository write permissions. Remotes on that host, over HTTPS
(`…/scm/PROJECT/repo.git`) or SSH (`ssh://git@host:7999/project/repo.git`),
are recognized.

- Creating repositories from Init needs a token with Project admin and
  Repository admin. Init offers the projects you may create repositories in,
  and your personal project; a new repository follows its project's
  permissions, so there is no public / private choice.
- HTTP access tokens can't make changes on behalf of the user, so the server
  may refuse Preferences ▸ SSH ▸ Add to Bitbucket Data Center. Add the key
  under Manage account ▸ SSH keys then.

## GitLab

Preferences ▸ Integrations ▸ GitLab connects a gitlab.com account, and
GitLab Self-Managed one server of your own. Their projects' merge requests
show in the Pull Requests section and their issues in GitLab Issues, with the
same views as GitHub's, and the saved token answers git's HTTPS prompts for
that host (username `oauth2`).

- **Personal access token** with the `api` scope (the only one that writes
  merge requests, issues and SSH keys). Create it under Edit profile ▸ Access
  tokens. For Self-Managed, enter the server's address too, with its path if
  GitLab runs under one (e.g. `https://example.com/gitlab`).
- **Connect to GitLab** (gitlab.com only) signs in through the browser with
  PKCE, so no client secret is needed. Builds don't ship a GitLab OAuth
  application yet: create one (User settings ▸ Applications, not
  confidential, scope `api`, redirect URI `http://127.0.0.1:47291/callback`)
  and start the app with `GITOCTA_GITLAB_CLIENT_ID=<application id>`, or set
  `CLIENT_ID` in `electron/hosting/gitlab.js`. Access tokens last two hours;
  Git Octa refreshes them.

What differs from GitHub:

- A project with issues turned off has no Issues section.
- GitLab's REST API can't request changes, so a review is a comment or an
  approval.
- Merge methods follow the project: merge commit or fast-forward, and squash
  unless the project never squashes. "Rebase" isn't offered.

## Azure DevOps

Preferences ▸ Integrations ▸ Azure DevOps keeps an organization and a
personal access token (User settings ▸ Personal access tokens) with Code
(Read, write & manage) and Project and Team (Read). Azure Repos remotes
(`dev.azure.com`, `*.visualstudio.com` and their SSH addresses) get the Pull
Requests section and views; Clone and Init use that organization; and the
token answers git's HTTPS prompts. Remotes in other organizations work when
the token covers them.

- Work items stay in Azure Boards, so there is no Issues section.
- "Close" is "Abandon". Request Changes votes "Waiting for author".
- Files are listed without line counts, and reviewers come from the
  project's default team.
- Azure DevOps has no API for SSH keys: copy the public key from its
  Integrations page and add it under User settings ▸ SSH public keys.
- Azure DevOps Server (on-premises) isn't supported yet.

