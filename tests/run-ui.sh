#!/bin/bash
# Usage: run-ui.sh [test.mjs] (default ui.e2e.mjs). Rebuilds the fixture, runs the app with isolated data and git config.
# GITOCTA_APP_BIN runs a packaged build instead (e.g. release/linux-unpacked/git-octa).
T=$(cd "$(dirname "$0")" && pwd); APP=$(dirname "$T"); S=$T/.out; F=$S/fixture
mkdir -p $S
export GIT_CONFIG_GLOBAL=$S/gitconfig GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME="Ada Lovelace" GIT_AUTHOR_EMAIL=ada@example.com GIT_COMMITTER_NAME="Ada Lovelace" GIT_COMMITTER_EMAIL=ada@example.com
# A private GPG home, so generating keys never touches the user's keyring.
export GNUPGHOME=$S/gnupg
# Keys generated under Preferences > SSH go here, not ~/.ssh.
export GITOCTA_SSH_DIR=$S/ssh
# GitHub requests go to the test's mock server, with a fake token (never the
# user's own GitHub CLI login).
export GITOCTA_GITHUB_API=http://127.0.0.1:9473 GH_TOKEN=octa-test-token; unset GITHUB_TOKEN
# "Connect to GitHub" signs in against the same mock, and the connected token
# answers git's HTTPS prompts for the local auth server.
export GITOCTA_GITHUB_WEB=http://127.0.0.1:9473 GITOCTA_GITHUB_CLIENT_ID=octa-test-client GITOCTA_GITHUB_GIT=http://127.0.0.1:9471
# Bitbucket Cloud requests go to another mock; its saved API token answers git's
# HTTPS prompts for the same local auth server.
export GITOCTA_BITBUCKET_API=http://127.0.0.1:9474/2.0 GITOCTA_BITBUCKET_WEB=http://127.0.0.1:9474 GITOCTA_BITBUCKET_GIT=http://127.0.0.1:9471
# Error reports go to the test's stand-in for Sentry (Preferences > Privacy).
export GITOCTA_REPORT_DSN=http://testkey@127.0.0.1:9476/1
# Empty values turn off the built-in OAuth client, so the token path is tested.
export GITOCTA_BITBUCKET_CLIENT_ID= GITOCTA_BITBUCKET_CLIENT_SECRET=
rm -rf $F $S/shots $S/userdata $GNUPGHOME $GITOCTA_SSH_DIR; mkdir -p $F $S/userdata; mkdir -m 700 $GNUPGHOME; : > $GIT_CONFIG_GLOBAL
( cd $F; git init -q -b main demo && cd demo
  for i in 1 2 3; do printf "line %s\n" $(seq 1 30) > app.txt; echo "v$i" >> app.txt; echo "# Demo $i" > README.md; git add -A; git commit -qm "Commit number $i"; done
  git switch -qc feature/login; echo "login" > login.txt; git add -A; git commit -qm "Add login page"; echo more >> login.txt; git commit -qam "Polish login"
  git switch -q main; echo hotfix >> README.md; git commit -qam "Hotfix readme"; git merge -q --no-edit feature/login; git tag v1.0
  git switch -qc experiment; echo exp > exp.txt; git add -A; git commit -qm "Experiment"; git switch -q main
  # -i.bak works with both GNU and BSD (macOS) sed.
  sed -i.bak 's/line 3$/line 3 EDITED/; s/line 27$/line 27 EDITED/' app.txt && rm app.txt.bak; echo untracked > notes.txt
  cd $F && git clone -q --bare demo private.git ) 2>/dev/null
echo "[\"$F/demo\"]" > $S/userdata/recent.json
node $T/auth-git-server.mjs $F 9471 x-access-token:gho_octatest,x-bitbucket-api-token-auth:bb-test-token > $S/gitserver.log 2>&1 & GS=$!
# The electron package exports its binary's path for this platform. On a fresh
# install it first downloads the binary, printing progress to stdout, so that
# happens in a separate run.
node -e "require('$APP/node_modules/electron')" >&2
ELECTRON=$(node -p "require('$APP/node_modules/electron')")
# Keep the window rendering while other windows cover it: Chromium otherwise
# pauses animation frames there, and steps that wait for one time out.
# --inspect: the main process, where the tests answer native file dialogs.
GITOCTA_USER_DATA=$S/userdata GITOCTA_DEBUG=1 ${GITOCTA_APP_BIN:-$ELECTRON $APP} --remote-debugging-port=9339 --inspect=9340 \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling > $S/electron.log 2>&1 & EL=$!
# How the tests start a second Git Octa (`git-octa <path>` while one runs).
OCTA_LAUNCH="${GITOCTA_APP_BIN:-$ELECTRON $APP}" OCTA_USER_DATA=$S/userdata \
  node --no-warnings $T/${1:-ui.e2e.mjs} 9339 $F $S/shots 9471; RC=$?
kill $EL $GS 2>/dev/null; wait 2>/dev/null
gpgconf --kill gpg-agent 2>/dev/null
exit $RC
