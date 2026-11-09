// The git-octa terminal command that "Install Command Line Tool…" writes.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { appCommand, mcpCommand, launcher, target } = require(APP + '/electron/cli.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-cli-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('appCommand', () => {
  test('the installed executable', () => {
    assert.deepEqual(appCommand({ execPath: '/opt/Git Octa/git-octa', env: {} }, '/x'), ['/opt/Git Octa/git-octa']);
  });
  test('the AppImage file, not its mount', () => {
    const proc = { execPath: '/tmp/.mount_x/git-octa', env: { APPIMAGE: '/home/me/Git Octa.AppImage' } };
    assert.deepEqual(appCommand(proc, '/x'), ['/home/me/Git Octa.AppImage']);
  });
  test('electron and the app folder in development', () => {
    assert.deepEqual(appCommand({ execPath: '/e/electron', env: {}, defaultApp: true }, '/src/git-octa'), [
      '/e/electron',
      '/src/git-octa',
    ]);
  });
});

describe('mcpCommand', () => {
  test('a packaged build finds the server from the running binary', () => {
    const [exe, flag, code] = mcpCommand({ execPath: '/opt/Git Octa/git-octa', env: {} }, '/opt/x/app.asar');
    assert.equal(exe, '/opt/Git Octa/git-octa');
    assert.equal(flag, '-e');
    assert.match(code, /process\.resourcesPath/);
    assert.match(code, /app\.asar\/electron\/mcp\.js/);
    // No quotes: the same text goes in a .cmd file and a shell script.
    assert.doesNotMatch(code, /["']/);
  });
  test('the AppImage file, not its mount', () => {
    const proc = { execPath: '/tmp/.mount_x/git-octa', env: { APPIMAGE: '/home/me/Git Octa.AppImage' } };
    assert.equal(mcpCommand(proc, '/x')[0], '/home/me/Git Octa.AppImage');
  });
  test('the script itself in development', () => {
    assert.deepEqual(mcpCommand({ execPath: '/e/electron', env: {}, defaultApp: true }, '/src/git-octa'), [
      '/e/electron',
      path.join('/src/git-octa', 'electron', 'mcp.js'),
    ]);
  });
});

describe('target', () => {
  test('per platform', () => {
    assert.equal(target('darwin', {}), '/usr/local/bin/git-octa');
    assert.equal(target('linux', {}), path.join(os.homedir(), '.local', 'bin', 'git-octa'));
    assert.equal(
      target('win32', { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }),
      path.join('C:\\Users\\me\\AppData\\Local', 'git-octa', 'bin', 'git-octa.cmd'),
    );
  });
});

describe('launcher', () => {
  test('Windows: start with the arguments, % doubled', () => {
    const exe = 'C:\\Program Files\\Git Octa 100%\\Git Octa.exe';
    const text = launcher('win32', [exe], [exe, '-e', 'x()']);
    assert.match(text, /\r\nstart "" "C:\\Program Files\\Git Octa 100%%\\Git Octa\.exe" %\*\r\nexit \/b\r\n/);
  });

  test('Windows: mcp and --json run the server in node mode, in the foreground', () => {
    const exe = 'C:\\Git Octa\\Git Octa.exe';
    const text = launcher('win32', [exe], [exe, '-e', 'x()']);
    assert.match(text, /\r\nif \/i "%~1"=="mcp" goto mcp\r\nif \/i "%~1"=="--json" goto mcp\r\n/);
    // setlocal: node mode must not stay set in the terminal it ran from.
    assert.match(
      text,
      /\r\n:mcp\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Git Octa\\Git Octa\.exe" "-e" "x\(\)" -- %\*\r\n$/,
    );
  });

  test(
    'macOS and Linux: passes the arguments and the folder it ran in',
    { skip: process.platform === 'win32' },
    async () => {
      // A stand-in for the app with a quote and a space in its path.
      const app = path.join(tmp, "Git Octa's", 'app');
      const out = path.join(tmp, 'out.txt');
      fs.mkdirSync(path.dirname(app), { recursive: true });
      fs.writeFileSync(
        app,
        `#!/bin/sh\n{ pwd; for a in "$@"; do echo "$a"; done; } > '${out}.part' && mv '${out}.part' '${out}'\n`,
        {
          mode: 0o755,
        },
      );
      const cmd = path.join(tmp, 'git-octa');
      fs.writeFileSync(cmd, launcher('linux', [app, '/app dir'], [app, 'mcp.js']), { mode: 0o755 });
      const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'repo-')));

      const started = Date.now();
      execFileSync(cmd, ['.', 'a b'], { cwd: repo });
      // It returns without waiting for the app, which runs in the background.
      while (!fs.existsSync(out)) {
        if (Date.now() - started > 5000) assert.fail('the app was not started');
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('\n'), [repo, '/app dir', '.', 'a b']);
    },
  );

  test(
    'macOS and Linux: mcp runs in the foreground in node mode, on the caller’s stdin and stdout',
    { skip: process.platform === 'win32' },
    () => {
      // A stand-in for the app binary: echoes its node-mode flag, arguments and input.
      const app = path.join(tmp, 'node-app');
      fs.writeFileSync(app, '#!/bin/sh\necho "node=$ELECTRON_RUN_AS_NODE $*"\ncat\n', { mode: 0o755 });
      const cmd = path.join(tmp, 'git-octa-mcp');
      fs.writeFileSync(cmd, launcher('linux', [app, '/app dir'], [app, '-e', 'x()']), { mode: 0o755 });
      const out = execFileSync(cmd, ['mcp'], { input: '{"jsonrpc":"2.0"}\n', encoding: 'utf8' });
      assert.equal(out, 'node=1 -e x() -- mcp\n{"jsonrpc":"2.0"}\n');
      // --json too, with its arguments after --, so the binary doesn't read them as its own options.
      const json = execFileSync(cmd, ['--json', 'log', '--limit', '3'], { input: '', encoding: 'utf8' });
      assert.equal(json, 'node=1 -e x() -- --json log --limit 3\n');
    },
  );
});

// Preferences ▸ Coding Agents ▸ Add: stand-in agent tools that keep the
// registered command in a file, refuse a second add like Claude Code does, and
// print `mcp get` the way each real one does.
describe('coding agent setup', { skip: process.platform === 'win32' && 'shell stand-ins' }, () => {
  const agents = require(APP + '/electron/agents.js');
  const stub = (id) => {
    const state = path.join(tmp, `${id}.state`);
    const log = path.join(tmp, `${id}.log`);
    const file = path.join(tmp, id);
    const get =
      id === 'codex'
        ? `printf '{"transport":{"type":"stdio","command":"%s","args":["mcp"]}}' "$(cat '${state}')"`
        : `printf 'git-octa:\\n  Scope: User config\\n  Command: %s\\n  Args: mcp\\n' "$(cat '${state}')"`;
    fs.writeFileSync(
      file,
      `#!/bin/sh
echo "$@" >> '${log}'
case "$1 $2" in
  "mcp get") if [ -f '${state}' ]; then ${get}; exit 0; fi; echo "No MCP server named git-octa" >&2; exit 1 ;;
  "mcp remove") rm -f '${state}'; exit 0 ;;
  "mcp add")
    ${id === 'claude' ? `if [ -f '${state}' ]; then echo "already exists in user config" >&2; exit 1; fi` : ':'}
    while [ "$1" != "--" ]; do shift; done; shift; printf '%s' "$1" > '${state}'; exit 0 ;;
esac
exit 2
`,
      { mode: 0o755 },
    );
    return { file, log: () => fs.readFileSync(log, 'utf8').trim().split('\n') };
  };
  const claude = stub('claude');
  const codex = stub('codex');
  process.env.GITOCTA_CLAUDE_BIN = claude.file;
  process.env.GITOCTA_CODEX_BIN = codex.file;
  after(() => {
    delete process.env.GITOCTA_CLAUDE_BIN;
    delete process.env.GITOCTA_CODEX_BIN;
  });

  test('not added, then added for every folder with the launcher’s full path, again after the app moved', async () => {
    const launcherFile = '/usr/local/bin/git-octa';
    assert.deepEqual(await agents.status('claude', launcherFile), {
      id: 'claude',
      name: 'Claude Code',
      found: true,
      added: false,
      current: false,
    });
    assert.equal((await agents.add('claude', launcherFile)).current, true);
    assert.equal((await agents.add('codex', launcherFile)).current, true);
    assert.ok(claude.log().includes(`mcp add --scope user git-octa -- ${launcherFile} mcp`));
    assert.ok(codex.log().includes(`mcp add git-octa -- ${launcherFile} mcp`));
    // A launcher elsewhere: added, but not this one; adding again replaces it.
    const moved = '/opt/other/git-octa';
    assert.equal((await agents.status('claude', moved)).current, false);
    assert.equal((await agents.status('claude', moved)).added, true);
    assert.equal((await agents.add('claude', moved)).current, true);
    assert.ok(claude.log().includes('mcp remove git-octa --scope user'));
  });

  test('an agent that isn’t installed', async () => {
    process.env.GITOCTA_CODEX_BIN = 'none';
    try {
      assert.equal((await agents.status('codex', '/x')).found, false);
      await assert.rejects(agents.add('codex', '/x'), /Codex isn't installed/);
    } finally {
      process.env.GITOCTA_CODEX_BIN = codex.file;
    }
    await assert.rejects(agents.status('cursor', '/x'), /Unknown agent/);
  });
});

// New Agent Task: the script the terminal runs, which terminal, and starting one.
describe('agent tasks', () => {
  const tasks = require(APP + '/electron/agent-tasks.js');

  test('macOS and Linux: a shell script that reads the task from a file, removes its folder and goes to the worktree', () => {
    const s = tasks.script('darwin', { dir: "/w/it's", bin: '/bin/claude', promptFile: '/t/task.txt', folder: '/t' });
    assert.equal(s.ext, '.command');
    assert.ok(
      s.text.startsWith(
        `#!/bin/sh\ntask="$(cat '/t/task.txt')"\nrm -rf '/t'\ncd '/w/it'\\''s' || exit 1\n'/bin/claude' "$task"\n`,
      ),
      s.text,
    );
    assert.equal(tasks.script('linux', { dir: '/w', bin: '/b', promptFile: '/p', folder: '/t' }).ext, '.sh');
  });

  test('Windows: a PowerShell script with single quotes doubled', () => {
    const s = tasks.script('win32', {
      dir: "C:\\it's",
      bin: 'C:\\npm\\claude.cmd',
      promptFile: 'C:\\t\\task.txt',
      folder: 'C:\\t',
    });
    assert.equal(s.ext, '.ps1');
    assert.equal(
      s.text,
      [
        "$task = Get-Content -Raw -LiteralPath 'C:\\t\\task.txt'",
        "Remove-Item -LiteralPath 'C:\\t' -Recurse -Force -ErrorAction SilentlyContinue",
        "Set-Location -LiteralPath 'C:\\it''s'",
        "& 'C:\\npm\\claude.cmd' $task",
        '',
      ].join('\r\n'),
    );
  });

  test('which terminal runs it on each system', async () => {
    const only =
      (...names) =>
      async (bin) =>
        names.includes(bin) ? `/usr/bin/${bin}` : null;
    assert.deepEqual(await tasks.terminalCommand('darwin', '/w', '/t/s.command', only(), {}), ['open', '/t/s.command']);
    assert.deepEqual(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only('kitty', 'xterm'), {}), [
      'kitty',
      '--directory',
      '/w',
      'sh',
      '/t/s.sh',
    ]);
    assert.deepEqual(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only('foot'), { TERMINAL: 'foot' }), [
      'foot',
      '-e',
      'sh',
      '/t/s.sh',
    ]);
    assert.equal(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only(), {}), null);
    const ps = ['powershell.exe', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\t\\s.ps1'];
    assert.deepEqual(await tasks.terminalCommand('win32', 'C:\\w', 'C:\\t\\s.ps1', only('wt'), {}), [
      'wt',
      '-d',
      'C:\\w',
      ...ps,
    ]);
    assert.deepEqual(await tasks.terminalCommand('win32', 'C:\\w', 'C:\\t\\s.ps1', only(), {}), ps);
    assert.deepEqual(
      await tasks.terminalCommand('linux', '/w', '/t/s.sh', only(), { GITOCTA_AGENT_TERMINAL: '/bin/sh' }),
      ['/bin/sh', '/t/s.sh'],
    );
  });

  test(
    'start: runs the agent in the worktree with the task, word for word, and remembers it until forgotten',
    { skip: process.platform === 'win32' && 'shell stand-ins' },
    async () => {
      const settings = require(APP + '/electron/settings.js');
      settings.useDir(fs.mkdtempSync(path.join(tmp, 'data-')));
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'work-')));
      const out = path.join(tmp, 'agent.out');
      const bin = path.join(tmp, 'agent-stub');
      fs.writeFileSync(bin, `#!/bin/sh\n{ pwd; printf '%s' "$1"; } > '${out}'\n`, { mode: 0o755 });
      const saved = process.env.GITOCTA_CLAUDE_BIN;
      process.env.GITOCTA_CLAUDE_BIN = bin;
      try {
        const task = `Fix the "login" bug\nand $(don't) run this`;
        let ran;
        const t = await tasks.start({
          dir,
          agent: 'claude',
          task,
          branch: 'agent/fix',
          // On Linux, an xterm is "installed"; the script is its last argument.
          which: async (b) => (b === 'xterm' ? '/usr/bin/xterm' : null),
          spawnDetached: (file, args) => (ran = [file, ...args]),
        });
        assert.equal(ran[0], process.platform === 'darwin' ? 'open' : 'xterm');
        // Run the script the terminal would, with no terminal attached.
        execFileSync('sh', [ran.at(-1)], { stdio: ['ignore', 'ignore', 'inherit'] });
        assert.equal(fs.readFileSync(out, 'utf8'), `${dir}\n${task}`);
        // The script took its folder with it.
        assert.equal(fs.existsSync(path.dirname(ran.at(-1))), false);
        assert.equal(t.name, 'Claude Code');
        assert.equal(tasks.list()[dir].branch, 'agent/fix');
        tasks.forget(dir);
        assert.deepEqual(tasks.list(), {});
        await assert.rejects(
          tasks.start({ dir, agent: 'claude', task: '  ', which: async () => null, spawnDetached: () => {} }),
          /Describe the task first/,
        );
        await assert.rejects(
          tasks.start({ dir, agent: 'nope', task: 'x', which: async () => null, spawnDetached: () => {} }),
          /Unknown agent/,
        );
        // When the terminal can't start, the script's folder goes too.
        const folders = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('git-octa-task-')).length;
        const before = folders();
        await assert.rejects(
          tasks.start({
            dir,
            agent: 'claude',
            task: 'x',
            which: async (b) => (b === 'xterm' ? '/usr/bin/xterm' : null),
            spawnDetached: () => {
              throw new Error('spawn failed');
            },
          }),
          /spawn failed/,
        );
        assert.equal(folders(), before);
      } finally {
        if (saved === undefined) delete process.env.GITOCTA_CLAUDE_BIN;
        else process.env.GITOCTA_CLAUDE_BIN = saved;
      }
    },
  );
});

// Install Command Line Tool… where the folder needs an administrator: macOS
// asks for the password through osascript (a stand-in here, first on PATH).
describe(
  'installing where only an administrator may write',
  { skip: (process.platform !== 'darwin' || process.getuid?.() === 0) && 'macOS, as a user' },
  () => {
    const { install } = require(APP + '/electron/cli.js');
    const locked = path.join(tmp, 'locked');
    const bin = path.join(tmp, 'osascript-bin');
    const saved = { PATH: process.env.PATH, target: process.env.GITOCTA_CLI_TARGET };
    const stub = (body) => fs.writeFileSync(path.join(bin, 'osascript'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const withTarget = async (fn) => {
      fs.mkdirSync(locked, { recursive: true });
      fs.mkdirSync(bin, { recursive: true });
      fs.chmodSync(locked, 0o500);
      process.env.PATH = `${bin}${path.delimiter}${saved.PATH}`;
      process.env.GITOCTA_CLI_TARGET = path.join(locked, 'git-octa');
      try {
        await fn();
      } finally {
        fs.chmodSync(locked, 0o700);
        process.env.PATH = saved.PATH;
        if (saved.target === undefined) delete process.env.GITOCTA_CLI_TARGET;
        else process.env.GITOCTA_CLI_TARGET = saved.target;
      }
    };

    test('installs through the administrator prompt', () =>
      withTarget(async () => {
        // osascript passes the script's argv: the temp file, its folder and the target.
        const seen = path.join(tmp, 'admin-install');
        stub(`shift 6; cp "$1" '${seen}.script'; printf '%s\\n' "$1" "$2" "$3" > '${seen}.args'`);
        const r = await install(['/Applications/Git Octa.app/Contents/MacOS/Git Octa'], ['x', 'mcp']);
        assert.equal(r.file, process.env.GITOCTA_CLI_TARGET);
        assert.match(fs.readFileSync(`${seen}.script`, 'utf8'), /^#!\/bin\/sh/);
        const [temp, folder, dest] = fs.readFileSync(`${seen}.args`, 'utf8').trim().split('\n');
        assert.deepEqual([folder, dest], [locked, r.file]);
        // The temp copy is removed afterwards.
        assert.equal(fs.existsSync(temp), false);
      }));

    test('cancelling the prompt installs nothing; another failure is an error', () =>
      withTarget(async () => {
        stub('echo "execution error: User canceled. (-128)" >&2; exit 1');
        assert.equal(await install(['/x'], ['x', 'mcp']), null);
        stub('echo "execution error: something else (-1)" >&2; exit 1');
        await assert.rejects(install(['/x'], ['x', 'mcp']), /something else/);
      }));
  },
);

test(
  'an install that fails for another reason is an error',
  { skip: process.platform === 'win32' && 'posix paths' },
  async () => {
    const { install } = require(APP + '/electron/cli.js');
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    const saved = process.env.GITOCTA_CLI_TARGET;
    process.env.GITOCTA_CLI_TARGET = path.join(file, 'git-octa');
    try {
      await assert.rejects(install(['/x'], ['x', 'mcp']), { code: 'EEXIST' });
    } finally {
      if (saved === undefined) delete process.env.GITOCTA_CLI_TARGET;
      else process.env.GITOCTA_CLI_TARGET = saved;
    }
  },
);

test('the terminals each system offers open in the folder', () => {
  const { TERMINALS_BY_PLATFORM } = require(APP + '/electron/external-tools.js');
  for (const [platform, list] of Object.entries(TERMINALS_BY_PLATFORM))
    for (const [id, label, argv] of list) {
      const args = argv('/w');
      assert.ok(label && args[0], `${platform} ${id}`);
      // A few start in the current folder: the caller runs them there.
      if (!['xterm', 'pwsh', 'powershell', 'cmd'].includes(id))
        assert.ok(
          args.some((a) => a.includes('/w')),
          id,
        );
    }
});

test('agent tasks: each Linux terminal runs the script in the worktree', async () => {
  const tasks = require(APP + '/electron/agent-tasks.js');
  const ids = ['konsole', 'gnome-terminal', 'xfce4-terminal', 'alacritty', 'kitty', 'wezterm', 'foot', 'xterm'];
  for (const id of ids) {
    const argv = await tasks.terminalCommand(
      'linux',
      '/w',
      '/t/s.sh',
      async (b) => (b === id ? `/usr/bin/${b}` : null),
      {},
    );
    assert.equal(argv[0], id);
    assert.equal(argv.at(-1), '/t/s.sh');
    if (id !== 'xterm')
      assert.ok(
        argv.some((a) => a.includes('/w')),
        id,
      );
  }
});
