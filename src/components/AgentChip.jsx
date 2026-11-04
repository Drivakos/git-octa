import Icon from '../icons.jsx';
import { fullDate } from '../util.js';

// Which coding agent was started on a worktree (New Agent Task), on its row in
// the left panel and on its uncommitted changes row. The task is in the tooltip.
export default function AgentChip({ task }) {
  return (
    <span
      className="agent-chip"
      data-test="agent-chip"
      title={`${task.name} task, started ${fullDate(task.started / 1000)}:\n${task.task}`}
    >
      <Icon name="terminal" size={11} />
      {task.name}
    </span>
  );
}
