import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { Agents } from './prefs/Agents.jsx';
import { AiSettings } from './prefs/Ai.jsx';
import { Commit } from './prefs/Commit.jsx';
import { Conflicts } from './prefs/Conflicts.jsx';
import { Editor } from './prefs/Editor.jsx';
import { Encoding } from './prefs/Encoding.jsx';
import { Experimental } from './prefs/Experimental.jsx';
import { General } from './prefs/General.jsx';
import { Gitflow } from './prefs/Gitflow.jsx';
import { Hooks } from './prefs/Hooks.jsx';
import { Integrations } from './prefs/Integrations.jsx';
import { Lfs } from './prefs/Lfs.jsx';
import { Notifications } from './prefs/Notifications.jsx';
import { Profiles } from './prefs/Profiles.jsx';
import { Signing } from './prefs/Signing.jsx';
import { Sparse } from './prefs/Sparse.jsx';
import { Ssh } from './prefs/Ssh.jsx';
import { Tools } from './prefs/Tools.jsx';
import { Ui } from './prefs/Ui.jsx';
import { initials, matchesQuery } from './prefs/shared.jsx';

// Full-window preferences: "Exit Preferences",
// app-wide sections, then a "This Repository" group for the open
// repository. Each page is a column of setting rows (label, control, help).

// The app-wide sections, in order.
const APP_SECTIONS = [
  ['general', 'General', 'gear'],
  ['profile', 'Profiles', 'user'],
  ['ssh', 'SSH', 'shield'],
  ['integrations', 'Integrations', 'cloud'],
  ['ai', 'AI', 'sparkles'],
  ['tools', 'External Tools', 'wrench'],
  ['notifications', 'Notifications', 'bell'],
  ['ui', 'UI Customization', 'palette'],
  ['signing', 'Commit Signing', 'pen'],
  ['editor', 'Editor', 'code'],
  ['experimental', 'Experimental', 'flask'],
];

const REPO_SECTIONS = [
  ['encoding', 'Encoding', 'type'],
  ['gitflow', 'Gitflow', 'gitflow'],
  ['hooks', 'Git Hooks', 'braces'],
  ['commit', 'Commit', 'commit'],
  ['conflicts', 'Conflict Warnings', 'warning'],
  ['lfs', 'LFS', 'file'],
  ['sparse', 'Sparse Checkout', 'layers'],
  ['agents', 'Coding Agents', 'terminal'],
];

// What Preferences search matches, besides each section's title: the
// settings on its page. Keep in step with the pages below.
const KEYWORDS = {
  general:
    'background fetch auto-fetch interval minutes check for updates automatically new version release auto-prune update submodules automatically default pull rebase fast-forward initial branch default branch name load the whole history commits to load at first lazy load older commits scrolling remember tabs saved credentials passwords warn about conflicts target branch',
  profile: 'my profiles profile name author name author email identity user .gitconfig',
  ssh: 'ssh private key public key use the system ssh agent create an ssh key pair generate copy public key add public key to github bitbucket',
  integrations:
    'github gitlab gitlab self-managed bitbucket bitbucket data center azure devops server personal access token api token organization authorize sign in connect disconnect oauth pull requests merge requests issues ssh key',
  ai: 'ai features provider openai anthropic claude gemini azure ollama openai-compatible api key model sending code custom instructions commit messages stash messages regroup commits',
  tools:
    'external merge tool diff tool external editor open file command open repo command external terminal terminal command',
  notifications: 'system notifications desktop',
  ui: 'theme dark light logo where notifications appear toasts date/time locale date format date word format long date format text under toolbar icons labels spell-check spellcheck author initials avatars gravatar branches shown in the graph auto-focus refs column author date message description sha changes graph lines slim graph column dim other branches hovering faded label left panel zoom columns',
  signing:
    'gpg format openpgp ssh gpg program signing key create a gpg key generate sign every commit sign every tag passphrase',
  editor:
    'font monospace font size tab size line endings eol crlf lf syntax highlighting show line numbers word wrap default diff view inline split hunk',
  experimental: 'git executable bundled git system git openssh',
  encoding: 'default encoding charset utf-8 windows-1252 latin',
  gitflow: 'gitflow branches prefixes feature release hotfix support develop master main initialize version tag',
  hooks: 'git hooks folder directory core.hookspath commit without running hooks no-verify pre-commit',
  commit:
    'push right after committing no-verify hooks merge behavior squash commit template start new messages from the template strip comment lines summary description',
  conflicts: 'conflict warnings warn about conflicts target branches current target',
  lfs: 'git lfs large files set up lfs initialize tracked patterns track untrack lfs pull fetch',
  sparse: 'sparse checkout paths to include cone disable sparse checkout reapply',
  agents:
    'coding agents mcp model context protocol server claude code codex ai let agents read change write stage commit allow access',
};

export default function Preferences({ section, setSection, onClose, repo, ui, act, toast, gitflow, lfs, sparse }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('.modal') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const all = [...APP_SECTIONS, ...(repo ? REPO_SECTIONS : [])];
  // 'integrations:gitlab' opens a page of Integrations.
  const [sectionId, sub] = String(section).split(':');
  const current = all.find(([id]) => id === sectionId) ?? APP_SECTIONS[0];
  const [id, title] = current;
  // Search: the nav keeps the matching sections, and the open page marks
  // the matching settings.
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = ([key, label]) => !words.length || matchesQuery(`${label} ${KEYWORDS[key] ?? ''}`, words);
  const appShown = APP_SECTIONS.filter(hit);
  const repoShown = repo ? REPO_SECTIONS.filter(hit) : [];
  const firstHit = [...appShown, ...repoShown][0]?.[0];
  const onPage = words.length > 0 && [...appShown, ...repoShown].some(([key]) => key === id);
  useEffect(() => {
    if (words.length && !onPage && firstHit) setSection(firstHit);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageRef = useRef(null);
  const wordsKey = words.join(' ');
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return undefined;
    let scrolled = false;
    // Pages load their settings asynchronously, so mark again as they render.
    const mark = () => {
      const q = wordsKey ? wordsKey.split(' ') : [];
      let first = null;
      for (const el of page.querySelectorAll('.pref-row, .pref-sub, .check, .pref-block-label')) {
        const text = el.classList.contains('pref-row')
          ? `${el.querySelector(':scope > .pref-label')?.textContent ?? ''} ${el.querySelector(':scope > .pref-control > .pref-help')?.textContent ?? ''}`
          : el.textContent;
        const on = q.length > 0 && matchesQuery(text, q);
        el.classList.toggle('pref-hit', on);
        if (on && !first) first = el;
      }
      if (first && !scrolled) {
        scrolled = true;
        first.scrollIntoView({ block: 'center' });
      }
    };
    mark();
    if (!wordsKey) return undefined;
    const watch = new MutationObserver(mark);
    watch.observe(page, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [wordsKey, id]);
  const nav = ([key, label, icon]) => (
    <button
      key={key}
      className={`pref-nav ${key === id ? 'on' : ''}`}
      data-section={key}
      onClick={() => setSection(key)}
    >
      <Icon name={icon} size={18} /> {label}
    </button>
  );
  // The current profile shows above the sections.
  const [profiles, setProfiles] = useState(null);
  const [profilesEpoch, setProfilesEpoch] = useState(0);
  useEffect(() => {
    api
      .profilesGet()
      .then(setProfiles)
      .catch(() => setProfiles(null));
  }, [profilesEpoch]);
  const activeProfile = profiles?.list.find((x) => x.id === profiles.active);
  const name = activeProfile?.name || 'Default Profile';
  return (
    <div className="prefs">
      <nav className="prefs-side">
        <button className="pref-exit" onClick={onClose}>
          <Icon name="logout" size={18} /> Exit Preferences
        </button>
        <div className="side-filter pref-search">
          <input
            autoFocus
            placeholder="Search settings"
            value={query}
            spellCheck={false}
            data-test="prefs-search"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                // Clears the search; a second Escape leaves Preferences.
                e.stopPropagation();
                setQuery('');
              } else if (e.key === 'Enter' && firstHit) setSection(firstHit);
            }}
          />
          <Icon name="search" size={13} />
        </div>
        <div className="pref-group">Current profile</div>
        <button
          className="pref-profile"
          onClick={() => setSection('profile')}
          title={
            activeProfile
              ? `${activeProfile.authorName || 'No author name'} <${activeProfile.authorEmail || 'no email'}>`
              : undefined
          }
        >
          <span className="pref-avatar">{initials(name)}</span>
          <span className="pref-profile-name">{name}</span>
        </button>
        {appShown.length > 0 && <div className="pref-group">Preferences</div>}
        {appShown.map(nav)}
        {words.length > 0 && !appShown.length && !repoShown.length && (
          <div className="pref-none">No settings match “{query.trim()}”</div>
        )}
        {repoShown.length > 0 && (
          <>
            <div className="pref-group repo">
              <div>This Repository</div>
              <div className="pref-repo">
                <Icon name="folder" size={13} /> Repo: {repo.name}
              </div>
            </div>
            {repoShown.map(nav)}
          </>
        )}
      </nav>
      <main className={`prefs-main ${id === 'integrations' ? 'split' : ''}`}>
        {id === 'integrations' ? (
          <div className="prefs-split-host" ref={pageRef}>
            <Integrations
              toast={toast}
              sub={sub}
              setSub={(x) => setSection(`integrations:${x}`)}
              words={words}
              setSection={setSection}
            />
          </div>
        ) : (
          <div className="prefs-page" ref={pageRef}>
            <h2>{title}</h2>
            {id === 'general' && <General ui={ui} toast={toast} />}
            {id === 'profile' && <Profiles toast={toast} onChange={() => setProfilesEpoch((n) => n + 1)} />}
            {id === 'ssh' && <Ssh toast={toast} />}
            {id === 'ai' && <AiSettings toast={toast} />}
            {id === 'tools' && <Tools toast={toast} />}
            {id === 'ui' && <Ui ui={ui} />}
            {id === 'notifications' && <Notifications ui={ui} toast={toast} />}
            {id === 'editor' && <Editor ui={ui} />}
            {id === 'signing' && <Signing act={act} repo={repo} toast={toast} />}
            {id === 'experimental' && <Experimental toast={toast} />}
            {id === 'commit' && repo && <Commit repo={repo} ui={ui} toast={toast} />}
            {id === 'hooks' && repo && <Hooks repo={repo} toast={toast} />}
            {id === 'conflicts' && repo && <Conflicts repo={repo} ui={ui} toast={toast} setSection={setSection} />}
            {id === 'gitflow' && repo && <Gitflow gitflow={gitflow} act={act} repo={repo} />}
            {id === 'lfs' && repo && <Lfs lfs={lfs} act={act} repo={repo} />}
            {id === 'encoding' && repo && <Encoding repo={repo} act={act} />}
            {id === 'sparse' && repo && <Sparse sparse={sparse} act={act} />}
            {id === 'agents' && repo && <Agents repo={repo} toast={toast} />}
          </div>
        )}
      </main>
    </div>
  );
}
