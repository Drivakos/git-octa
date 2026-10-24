import { Row, SavedInput, box, useRepoSettings } from './shared.jsx';

// Preferences: the Commit page.

// The Commit page.
export function Commit({ repo, ui, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s) return null;
  const tpl = s.template ?? { summary: '', body: '', apply: false };
  return (
    <>
      <Row
        label="Push right after committing"
        help="Also the toggle under the commit button; it applies to every repository."
      >
        {box(ui.pushAfterCommit, ui.setPushAfterCommit, 'push-after-commit')}
      </Row>
      <Row
        label={
          <>
            Commit without running hooks <span className="nowrap">(--no-verify)</span>
          </>
        }
      >
        {box(s.skipHooks, (v) => save({ skipHooks: v }), 'skip-hooks')}
      </Row>
      <h3 className="pref-sub">Merge Behavior</h3>
      <Row
        label="Squash"
        help="A local merge stages the combined result and stops there, so you review it and write the commit yourself."
      >
        {box(s.squashMerge, (v) => save({ squashMerge: v }), 'squash-merge')}
      </Row>
      <h3 className="pref-sub">Commit Template</h3>
      <p className="pref-intro">
        Text that every new commit message starts from, so summaries and descriptions follow the same shape.
      </p>
      <Row label="Start new messages from the template">
        {box(tpl.apply, (v) => save({ template: { ...tpl, apply: v } }), 'template-apply')}
      </Row>
      <Row
        label="Strip # comment lines from the message"
        help="Lines starting with # are left out of the commit message, so the template can carry notes."
      >
        {box(s.stripComments, (v) => save({ stripComments: v }), 'strip-comments')}
      </Row>
      <Row label="Summary">
        <div className="count-input">
          <SavedInput
            value={tpl.summary}
            spellCheck={false}
            onSave={(v) => save({ template: { ...tpl, summary: v } })}
            data-test="template-summary"
          />
          <span className="count">{72 - (tpl.summary ?? '').length}</span>
        </div>
      </Row>
      <Row label="Description" wide>
        <SavedInput
          multiline
          rows={12}
          value={tpl.body}
          spellCheck={false}
          onSave={(v) => save({ template: { ...tpl, body: v } })}
        />
      </Row>
    </>
  );
}
