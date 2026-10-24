import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Shape } from '../Loading.jsx';
import { Row, SkField, SkLine } from './shared.jsx';

// Preferences: the Experimental page.

// The Experimental page. Git Octa always runs the git executable, so
// what's left to choose is which git: the one bundled with Git Octa, one
// found on this machine, or any other binary.
export function Experimental({ toast }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .gitExecutables()
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);
  const apply = async (fn, done) => {
    setBusy(true);
    try {
      const next = await fn();
      if (next) {
        setInfo(next);
        toast(done(next), 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const label = (v) => `${v.version ?? '?'}: ${v.path}`;
  const onChange = (value) => {
    if (value === '__browse') apply(api.browseGitExecutable, (n) => `Using ${label(n)}`);
    else
      apply(
        () => api.setGitExecutable(value),
        (n) =>
          n.path === 'bundled' ? 'Using the bundled git' : n.path ? `Using ${label(n)}` : 'Using the git on your PATH',
      );
  };
  const listed = info && info.path && info.path !== 'bundled' && !info.found.some((f) => f.path === info.path);
  return (
    <>
      <p className="pref-intro">
        These settings are still being tried out. They may change or go away, and you can switch them back at any time.
      </p>
      <h3 className="pref-sub">Git Executable</h3>
      <p className="pref-intro">
        Git Octa runs every git command through the git executable. By default that's the git bundled with Git Octa;
        pick the first <code>git</code> on your PATH or another install here, e.g. one with extra tools for your hooks.
      </p>
      {!info ? (
        <Shape label="Looking for git">
          <Row label="Git Executable" help="The git executable Git Octa uses to run git commands.">
            <SkField />
          </Row>
          <Row label="OpenSSH" help="Used by git for ssh:// and git@ remotes.">
            <SkLine w={200} h={10} />
          </Row>
        </Shape>
      ) : (
        <>
          <Row
            label="Git Executable"
            help="The git executable Git Octa uses to run git commands."
            warn={
              info.path === 'bundled' && !info.bundled
                ? 'This build has no bundled git; Git Octa uses the git on your PATH.'
                : !info.version
                  ? 'This git could not be run; Git Octa falls back to the git on your PATH.'
                  : info.outdated
                    ? `This git is older than Git Octa needs: ${info.version} < ${info.minimum}. Some features (like conflict prevention) may not work.`
                    : null
            }
          >
            <select
              value={info.path}
              disabled={busy}
              onChange={(e) => onChange(e.target.value)}
              data-test="git-executable"
            >
              {(info.bundled || info.path === 'bundled') && (
                <option value="bundled">
                  {info.bundled
                    ? `${info.bundled.version ?? '?'}: bundled with Git Octa`
                    : 'Bundled with Git Octa (not in this build)'}
                </option>
              )}
              <option value="">{`${info.path ? '' : `${info.version ?? '?'}: `}git on your PATH`}</option>
              {info.found.map((f) => (
                <option key={f.path} value={f.path}>
                  {label(f)}
                </option>
              ))}
              {listed && <option value={info.path}>{label(info)}</option>}
              <option value="__browse">Browse for a git executable…</option>
            </select>
          </Row>
          <Row label="OpenSSH" help="Used by git for ssh:// and git@ remotes.">
            <span className={info.ssh ? '' : 'muted'}>
              {info.ssh ?? 'Not found. SSH remotes need an SSH agent or the ssh client installed.'}
            </span>
          </Row>
        </>
      )}
    </>
  );
}
