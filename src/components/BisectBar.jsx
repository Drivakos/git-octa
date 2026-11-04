import Icon from '../icons.jsx';
import { short } from '../util.js';
import { Bar, Shape } from './Loading.jsx';

// While a bisect runs, above the graph: the commit to test with Good, Bad
// and Skip, then the first bad commit once it is found. `state` is
// bisectState (null while it loads); `subjectOf` names a commit.
export default function BisectBar({ state, subjectOf, act }) {
  if (!state) return <BisectBarSkeleton />;
  const commit = (sha) => (
    <button className="link mono" onClick={() => act.revealCommit(sha)} title="Show this commit in the graph">
      {short(sha)}
    </button>
  );
  const stop = (
    <button className="btn-outline" onClick={act.bisectStop} title="Go back to the branch the bisect started on">
      Stop Bisecting
    </button>
  );
  if (state.first)
    return (
      <div className="bisect-bar done" data-test="bisect-bar" role="status">
        <Icon name="flask" size={14} />
        <span className="bisect-text">
          First bad commit: {commit(state.first)} <strong>{subjectOf(state.first)}</strong>
        </span>
        {stop}
      </div>
    );
  if (state.candidates)
    return (
      <div className="bisect-bar done" data-test="bisect-bar" role="status">
        <Icon name="flask" size={14} />
        <span className="bisect-text">
          Only skipped commits are left. The first bad commit is one of{' '}
          {state.candidates.map((c, i) => (
            <span key={c}>
              {i > 0 && ', '}
              {commit(c)}
            </span>
          ))}
          .
        </span>
        {stop}
      </div>
    );
  const missing = !state.bad ? 'bad' : !state.good.length ? 'good' : null;
  return (
    <div className="bisect-bar" data-test="bisect-bar" role="status">
      <Icon name="flask" size={14} />
      <span className="bisect-text">
        {missing ? (
          `Bisecting: mark a ${missing} commit to begin.`
        ) : (
          <>
            Bisecting{state.steps ? `, about ${state.steps} step${state.steps === 1 ? '' : 's'} left` : ''}. Test{' '}
            {state.head && commit(state.head)} <strong>{state.head && subjectOf(state.head)}</strong>, then mark it:
          </>
        )}
      </span>
      <button
        className="btn-outline green"
        onClick={() => act.bisectMark('good')}
        title="This commit doesn't have the bug"
      >
        Good
      </button>
      <button className="btn-outline red" onClick={() => act.bisectMark('bad')} title="This commit has the bug">
        Bad
      </button>
      <button className="btn-outline" onClick={() => act.bisectMark('skip')} title="This commit can't be tested">
        Skip
      </button>
      {stop}
    </div>
  );
}

function BisectBarSkeleton() {
  return (
    <Shape className="bisect-bar" label="Loading the bisect">
      <Icon name="flask" size={14} />
      <span className="bisect-text sk-flow">
        <Bar w="45%" h={10} />
      </span>
    </Shape>
  );
}
