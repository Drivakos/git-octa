import { Shape } from '../Loading.jsx';
import { Row, SavedInput, SkBox, SkField, box, useRepoSettings, textareaHeight } from './shared.jsx';

// Preferences: the Commit page.

const PUSH_HELP = 'Also the toggle under the commit button; it applies to every repository.';
const SQUASH_HELP =
  'A local merge stages the combined result and stops there, so you review it and write the commit yourself.';
const STRIP_HELP = 'Lines starting with # are left out of the commit message, so the template can carry notes.';
const noVerify = (
  <>
    Commit without running hooks <span className="nowrap">(--no-verify)</span>
  </>
);
const TemplateIntro = () => (
  <p className="pref-intro">
    Text that every new commit message starts from, so summaries and descriptions follow the same shape.
  </p>
);

const CommitSkeleton = () => (
  <Shape label="Loading the commit settings">
    <Row label="Push right after committing" help={PUSH_HELP}>
      <SkBox />
    </Row>
    <Row label={noVerify}>
      <SkBox />
    </Row>
    <h3 className="pref-sub">Merge Behavior</h3>
    <Row label="Squash" help={SQUASH_HELP}>
      <SkBox />
    </Row>
    <h3 className="pref-sub">Commit Template</h3>
    <TemplateIntro />
    <Row label="Start new messages from the template">
      <SkBox />
    </Row>
    <Row label="Strip # comment lines from the message" help={STRIP_HELP}>
      <SkBox />
    </Row>
    <Row label="Summary">
      <SkField />
    </Row>
    <Row label="Description" wide>
      <SkField w="100%" h={textareaHeight(12)} style={{ maxWidth: 640 }} />
    </Row>
  </Shape>
);

// The Commit page.
export function Commit({ repo, ui, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s) return <CommitSkeleton />;
  const tpl = s.template ?? { summary: '', body: '', apply: false };
  return (
    <>
      <Row label="Push right after committing" help={PUSH_HELP}>
        {box(ui.pushAfterCommit, ui.setPushAfterCommit, 'push-after-commit')}
      </Row>
      <Row label={noVerify}>{box(s.skipHooks, (v) => save({ skipHooks: v }), 'skip-hooks')}</Row>
      <h3 className="pref-sub">Merge Behavior</h3>
      <Row label="Squash" help={SQUASH_HELP}>
        {box(s.squashMerge, (v) => save({ squashMerge: v }), 'squash-merge')}
      </Row>
      <h3 className="pref-sub">Commit Template</h3>
      <TemplateIntro />
      <Row label="Start new messages from the template">
        {box(tpl.apply, (v) => save({ template: { ...tpl, apply: v } }), 'template-apply')}
      </Row>
      <Row label="Strip # comment lines from the message" help={STRIP_HELP}>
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
