import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Check, Row, SkBox, SkButton, SkCheck } from './shared.jsx';

// Preferences: the Privacy page (error reports, electron/reporting.js).

const DETAILS = [
  ['git', 'Which git Git Octa uses, and its version'],
  ['stack', "Where in Git Octa's code the error came from"],
  ['settings', 'Settings that change how git talks to remotes'],
  ['activity', 'The last commands Git Octa ran, without their arguments'],
];

export function Privacy({ toast }) {
  const [prefs, setPrefs] = useState(null);
  useEffect(() => {
    api
      .settingsGet()
      .then(setPrefs)
      .catch(() => setPrefs({}));
  }, []);
  const r = prefs?.reporting;
  const save = (patch) =>
    api
      .settingsUpdate({ reporting: patch })
      .then(setPrefs)
      .catch((e) => toast(e.message, 'error'));
  const off = !r?.enabled;
  return (
    <>
      <Row
        label="Report errors"
        help="When Git Octa runs into an error it can't explain (a fetch or push that fails on the network, a bug, the window crashing), send a report so it can be fixed. Off: nothing is ever sent."
        warn={prefs && !prefs.reportingAvailable && "Sending reports isn't set up in this version of Git Octa."}
      >
        {r ? (
          <input
            type="checkbox"
            checked={!!r.enabled}
            disabled={!prefs.reportingAvailable}
            onChange={(e) => save({ enabled: e.target.checked })}
            data-test="report-enabled"
          />
        ) : (
          <SkBox />
        )}
      </Row>
      <Row
        label="Choose what to send"
        help="Show each report first, with what it holds and why, and send it only if you agree. Off: reports go right away with the details below."
      >
        {r ? (
          <input
            type="checkbox"
            checked={r.choose !== false}
            disabled={off}
            onChange={(e) => save({ choose: e.target.checked })}
            data-test="report-choose"
          />
        ) : (
          <SkBox />
        )}
      </Row>
      <Row
        label="Details to include"
        help="Always included: the error, and your Git Octa version and system. Never included: repository names or paths, branch or file names, code, passwords or tokens."
      >
        {DETAILS.map(([key, label]) =>
          r ? (
            <Check key={key} checked={!!r.fields?.[key]} onChange={(v) => save({ fields: { [key]: v } })}>
              {label}
            </Check>
          ) : (
            <SkCheck key={key}>{label}</SkCheck>
          ),
        )}
      </Row>
      <Row
        label="Error log"
        help="Errors are also written to a log on this computer, whether reports are on or off. The log is never sent."
      >
        {prefs ? (
          <button
            className="btn-outline"
            onClick={() => api.reportOpenLogs().catch((e) => toast(e.message, 'error'))}
            data-test="open-logs"
          >
            Open Logs Folder
          </button>
        ) : (
          <SkButton w={128} />
        )}
      </Row>
    </>
  );
}
