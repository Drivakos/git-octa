// Skeletons of the right-hand panels for pull requests, issues and
// submodules, of the Create Pull Request sheet and of Preferences. They live
// outside the files they stand in for so the app can show them while those load.
import Icon from '../icons.jsx';
import { Bar, Shape } from './Loading.jsx';
import { APP_SECTIONS, REPO_SECTIONS } from './prefs/sections.js';

const line = (w, h = 10) => (
  <div className="sk-flow">
    <Bar w={w} h={h} />
  </div>
);
const button = (w) => <Bar w={w} h={22} style={{ borderRadius: 3 }} />;
const field = (label, w) => (
  <div className="gh-field" key={label}>
    <div className="gh-field-label">{label}</div>
    <div className="gh-field-value sk-flow">
      <Bar w={w} h={10} />
    </div>
  </div>
);

// The head before the panel loads: its title, and its buttons to come.
export const PanelHeadSkeleton = ({ icon, title, buttons = 4 }) => (
  <div className="commit-head gh-head">
    <span>
      <Icon name={icon} size={13} /> {title}
    </span>
    <span className="gh-head-actions">
      {Array.from({ length: buttons }, (_, i) => (
        <span className="icon-btn tiny" key={i}>
          <Bar w={13} h={13} />
        </span>
      ))}
    </span>
  </div>
);

// A pull request's or an issue's details: state and title, author, actions,
// fields and description.
export function HostingBodySkeleton({ kind }) {
  const pr = kind === 'pr';
  return (
    <Shape className="gh-scroll" label={pr ? 'Loading the pull request' : 'Loading the issue'}>
      <div className="gh-title sk-flow">
        <Bar w={44} h={17} style={{ borderRadius: 10 }} />
        <Bar w="62%" h={13} />
      </div>
      <div className="gh-sub sk-flow">
        {pr && <Bar w={20} h={20} round />}
        <Bar w={pr ? '70%' : '45%'} h={10} />
      </div>
      <div className="gh-actions">
        {button(pr ? 130 : 84)}
        {pr && button(124)}
      </div>
      {pr && <div className="gh-stats small">{line('48%', 9)}</div>}
      <div className="gh-block">
        {pr
          ? [field('Reviewers', 110), field('Assignees', 90), field('Labels', 130)]
          : [field('State', 50), field('Assignees', 90), field('Labels', 130)]}
      </div>
      <div className="gh-block">
        <div className="gh-block-title">Description</div>
        {line('94%')}
        {line('86%')}
        {line('58%')}
      </div>
    </Shape>
  );
}

// The whole panel, while HostingPanels.jsx loads.
export const HostingPanelSkeleton = ({ kind, number }) => (
  <div className="panel gh-panel">
    <PanelHeadSkeleton
      icon={kind === 'pr' ? 'pr' : 'issue'}
      title={`${kind === 'pr' ? 'Pull Request' : 'Issue'} #${number}`}
    />
    <HostingBodySkeleton kind={kind} />
  </div>
);

// A submodule: name, status, actions and its remote URL.
export const SubmoduleBodySkeleton = () => (
  <Shape className="gh-scroll" label="Loading the submodule">
    <div className="gh-title sk-flow">
      <Bar w="45%" h={13} />
    </div>
    <div className="sm-status sk-flow" style={{ margin: '8px 12px' }}>
      <Bar w={13} h={13} round />
      <Bar w="60%" h={10} />
    </div>
    <div className="gh-actions">{button(96)}</div>
    <div className="gh-block">
      <div className="gh-input-label">Remote URL</div>
      <div className="input-row">
        <Bar w="100%" h={30} style={{ flex: 1, borderRadius: 'var(--radius)' }} />
        {button(44)}
      </div>
    </div>
  </Shape>
);

// The Create Pull Request sheet, while HostingPanels.jsx loads.
export const CreatePullRequestSkeleton = () => {
  const select = <Bar w="100%" h={30} style={{ borderRadius: 'var(--radius)' }} />;
  return (
    <div className="slidey">
      <div className="slidey-head">
        <span>
          <Icon name="pr" size={14} /> Create Pull Request
        </span>
        <span className="icon-btn tiny">
          <Bar w={13} h={13} />
        </span>
      </div>
      <Shape className="slidey-body" label="Loading">
        <div className="gh-pair">
          <div>
            <div className="gh-input-label">From Repo</div>
            {select}
            {select}
          </div>
          <div>
            <div className="gh-input-label">To Repo</div>
            {select}
            {select}
          </div>
        </div>
        <div className="gh-input-label">Title</div>
        {select}
        <div className="gh-input-label">Description</div>
        <Bar w="100%" h={120} style={{ borderRadius: 'var(--radius)' }} />
      </Shape>
    </div>
  );
};

// Preferences before its code loads: the sections and the page's title. The
// page then shows its own skeleton while its settings load.
export function PreferencesSkeleton({ section, repo }) {
  const id = String(section).split(':')[0];
  const all = [...APP_SECTIONS, ...(repo ? REPO_SECTIONS : [])];
  const title = (all.find(([key]) => key === id) ?? APP_SECTIONS[0])[1];
  const nav = ([key, label, icon]) => (
    <div key={key} className={`pref-nav ${key === id ? 'on' : ''}`}>
      <Icon name={icon} size={18} /> {label}
    </div>
  );
  return (
    <Shape className="prefs" label="Loading Preferences">
      <nav className="prefs-side">
        <div className="pref-exit">
          <Icon name="logout" size={18} /> Exit Preferences
        </div>
        <div className="side-filter pref-search">
          <Bar w="100%" h={34} style={{ borderRadius: 'var(--radius)' }} />
        </div>
        <div className="pref-group">Current profile</div>
        <div className="pref-profile">
          <Bar w={24} h={24} round />
          <Bar w={110} h={11} />
        </div>
        <div className="pref-group">Preferences</div>
        {APP_SECTIONS.map(nav)}
        {repo && (
          <>
            <div className="pref-group repo">
              <div>This Repository</div>
              <div className="pref-repo">
                <Icon name="folder" size={13} /> Repo: {repo.name}
              </div>
            </div>
            {REPO_SECTIONS.map(nav)}
          </>
        )}
      </nav>
      <main className={`prefs-main ${id === 'integrations' ? 'split' : ''}`}>
        {id !== 'integrations' && (
          <div className="prefs-page">
            <h2>{title}</h2>
          </div>
        )}
      </main>
    </Shape>
  );
}
