import { useEffect, useRef } from 'react';
import * as api from '../api.js';
import { openReport } from '../components/ReportDialog.jsx';

// Questions the main process asks the user through the page.

// Credentials for private repos: git/ssh ask, we show a dialog. A local
// command (not a fetch, pull, push or clone) asking for a connected
// account's sign-in is probably a hook or Git LFS: the user decides whether
// it gets the account's token.
export function useAskpassPrompt(dialogs) {
  useEffect(
    () =>
      window.octa.onAskpass(async (id, prompt, connected) => {
        if (connected) {
          const choice = await dialogs.choose({
            title: 'Use your connected account?',
            message: `git ${connected.command || 'a command'} is asking for a sign-in:\n\n${prompt.trim()}\n\nThis command doesn't fetch or push, so the request comes from something this repository runs, such as a hook or a Git LFS download. Use your connected account only if you trust this repository.`,
            choices: [
              { label: 'Use connected account', value: 'use', danger: true },
              { label: 'Type it in', value: 'type' },
            ],
          });
          if (choice !== 'type') return window.octa.askpassReply(id, null, choice === 'use');
        }
        const secret = /pass|token|secret|pin/i.test(prompt);
        const r = await dialogs.prompt({
          title: 'Authentication required',
          message: prompt,
          submitLabel: 'Continue',
          fields: [{ name: 'value', type: secret ? 'password' : 'text' }],
        });
        window.octa.askpassReply(id, r ? r.value : null);
      }),
    [dialogs.prompt], // eslint-disable-line react-hooks/exhaustive-deps
  );
}

// Errors no action was waiting on (a bug, the window crashing), when the
// user wants to see a report first: each gets a toast with Report….
export function usePendingReports(dialogs, toast) {
  const reportRef = useRef(null);
  reportRef.current = (id) => openReport({ dialogs, toast, id });
  useEffect(() => {
    const take = async () => {
      for (const p of await api.reportPending().catch(() => []))
        toast(p.title, 'error', {
          details: p.message,
          life: 0,
          action: { label: 'Report…', run: () => reportRef.current(p.id) },
        });
    };
    take();
    return window.octa.onReportPending(take);
  }, [toast]);
}
