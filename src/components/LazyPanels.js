import { lazy } from 'react';

// Panels and dialogs opened on demand, so they load in chunks of their own
// rather than at start-up. Their skeletons are in PanelSkeletons.jsx.
export const CloneDialog = lazy(() => import('./CloneDialog.jsx'));
export const InitDialog = lazy(() => import('./InitDialog.jsx'));
export const Preferences = lazy(() => import('./Preferences.jsx'));
const hostingPanel = (name) => lazy(() => import('./HostingPanels.jsx').then((m) => ({ default: m[name] })));
export const CreatePullRequest = hostingPanel('CreatePullRequest');
export const IssuePanel = hostingPanel('IssuePanel');
export const PullRequestPanel = hostingPanel('PullRequestPanel');
