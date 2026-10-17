// Gitflow: feature, release, hotfix and support branches.
const ops = require('./ops');
const { git } = require('./run');
const { branchExists, signHint, validBranch, withAutoStash } = require('./shared');
const { name } = require('./validate');

// git-flow's own config keys, so repositories set up with either tool work in both.
const GITFLOW_KINDS = ['feature', 'release', 'hotfix', 'support'];

module.exports = {
  // { initialized, master, develop, prefix: { feature, release, hotfix }, versionTag }
  async gitflowConfig(repo) {
    const out = await git(repo, ['config', '--get-regexp', '^gitflow\\.'], { okCodes: [0, 1] });
    const cfg = Object.fromEntries(
      out
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]),
    );
    const master = cfg['gitflow.branch.master'] ?? '';
    const develop = cfg['gitflow.branch.develop'] ?? '';
    return {
      initialized: Boolean(master && develop),
      master,
      develop,
      prefix: Object.fromEntries(GITFLOW_KINDS.map((k) => [k, cfg[`gitflow.prefix.${k}`] ?? `${k}/`])),
      versionTag: cfg['gitflow.prefix.versiontag'] ?? '',
    };
  },

  // "Initialize Gitflow": record the branch names and prefixes, and create
  // the develop branch from main/master if it doesn't exist yet.
  async gitflowInit(repo, { master, develop, prefix = {}, versionTag = '' }) {
    await validBranch(repo, master, 'branch name');
    await validBranch(repo, develop, 'branch name');
    if (master === develop) throw new Error('The production and development branches must differ');
    if (!(await branchExists(repo, master)))
      throw new Error(`There is no branch named ${master}. Make a first commit, or pick an existing branch.`);
    for (const k of GITFLOW_KINDS) {
      const p = prefix[k] ?? `${k}/`;
      if (typeof p !== 'string' || !p || /[\s\0~^:?*[\\]/.test(p) || p.startsWith('-'))
        throw new Error(`Invalid ${k} prefix: ${p}`);
    }
    if (typeof versionTag !== 'string' || /[\s\0~^:?*[\\]/.test(versionTag))
      throw new Error(`Invalid version tag prefix: ${versionTag}`);
    if (!(await branchExists(repo, develop))) await git(repo, ['branch', '--no-track', develop, master]);
    await git(repo, ['config', 'gitflow.branch.master', master]);
    await git(repo, ['config', 'gitflow.branch.develop', develop]);
    for (const k of GITFLOW_KINDS) await git(repo, ['config', `gitflow.prefix.${k}`, prefix[k] ?? `${k}/`]);
    await git(repo, ['config', 'gitflow.prefix.versiontag', versionTag]);
  },

  // Features and releases start from develop, hotfixes from main/master,
  // support branches (long-lived, never finished) from main/master or `from`
  // (e.g. a release tag).
  async gitflowStart(repo, kind, label, from) {
    const cfg = await ops.gitflowConfig(repo);
    if (!cfg.initialized) throw new Error('Initialize Gitflow first');
    if (!GITFLOW_KINDS.includes(kind)) throw new Error(`Unknown Gitflow branch type: ${kind}`);
    const base =
      kind === 'support' && from ? name(from) : kind === 'hotfix' || kind === 'support' ? cfg.master : cfg.develop;
    if (!(await git(repo, ['rev-parse', '-q', '--verify', `${base}^{commit}`], { okCodes: [0, 1] })).trim()) {
      throw new Error(`${base} ${from ? 'does not exist' : 'branch is required'} to start ${kind}`);
    }
    const branch = await validBranch(repo, `${cfg.prefix[kind]}${String(label).trim()}`, `${kind} name`);
    // Local changes come along to the new branch (stashed around the switch if needed).
    await withAutoStash(repo, `Auto stash before starting ${branch}`, () => git(repo, ['switch', '-c', branch, base]));
    return branch;
  },

  // Finish a feature (merge into develop), or a release / hotfix (merge into
  // main/master, tag it, merge into develop). Every step can run again, so
  // after resolving a conflict, finishing again picks up where it stopped.
  async gitflowFinish(repo, kind, label, { keepBranch = false, rebase = false, tagMessage = '' } = {}) {
    const cfg = await ops.gitflowConfig(repo);
    if (!cfg.initialized) throw new Error('Initialize Gitflow first');
    if (!GITFLOW_KINDS.includes(kind)) throw new Error(`Unknown Gitflow branch type: ${kind}`);
    if (kind === 'support') throw new Error('Support branches are long-lived and are not finished');
    const branch = `${cfg.prefix[kind]}${label}`;
    name(branch);
    const Kind = kind[0].toUpperCase() + kind.slice(1);
    if (!(await branchExists(repo, branch))) throw new Error(`No ${kind} to finish`);
    const needs = [cfg.develop, ...(kind === 'feature' ? [] : [cfg.master])];
    const missing = [];
    for (const b of needs) if (!(await branchExists(repo, b))) missing.push(b);
    if (missing.length)
      throw new Error(
        `${missing.join(' and ')} branch${missing.length > 1 ? 'es are' : ' is'} required to finish ${kind}`,
      );
    const st = await ops.status(repo);
    if (st.operation)
      throw new Error(
        `Finish the ${st.operation} in progress first (commit or abort it), then finish the ${kind} again.`,
      );
    // Local changes are stashed around the finish, as for pull and merge.
    const stash = st.staged.length || st.unstaged.length ? `Auto stash before finishing ${branch}` : null;
    if (stash) await git(repo, ['stash', 'push', '--include-untracked', '-m', stash]);
    const mergeInto = async (target) => {
      await git(repo, ['switch', target]);
      await git(repo, ['merge', '--no-ff', '--no-edit', '-m', `Merge branch '${branch}' into ${target}`, branch]).catch(
        (e) => {
          e.message += `\n\nResolve the conflicts and commit the merge, then choose Finish ${Kind} again.`;
          throw e;
        },
      );
    };
    try {
      if (kind === 'feature') {
        if (rebase) await git(repo, ['rebase', cfg.develop, branch]);
        await mergeInto(cfg.develop);
      } else {
        await mergeInto(cfg.master);
        const tag = `${cfg.versionTag}${label}`;
        name(tag);
        if (!(await git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { okCodes: [0, 1] })).trim()) {
          await git(repo, ['tag', '-a', tag, '-m', String(tagMessage).trim() || `${Kind} ${label}`, cfg.master]).catch(
            signHint,
          );
        }
        await mergeInto(cfg.develop);
      }
      if (!keepBranch) await git(repo, ['branch', '-d', branch]);
    } catch (e) {
      if (stash)
        e.message += `\n\nYour uncommitted changes were stashed as "${stash}". Pop that stash once you've finished.`;
      throw e;
    }
    if (stash) {
      await git(repo, ['stash', 'pop']).catch((e) => {
        throw new Error(
          `Finished, but reapplying your uncommitted changes caused conflicts. Resolve them; the changes are also kept in the stash.\n\n${e.message}`,
        );
      });
    }
  },
};
