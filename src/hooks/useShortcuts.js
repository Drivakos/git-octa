import { useEffect } from 'react';

// Keyboard shortcuts. The handlers come from refs that App sets on every
// render (src/commands.jsx builds keysRef's), so the listener is added once.
export default function useShortcuts({ keysRef, actRef, paletteRef, repoRef }) {
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      const blocked = document.querySelector('.modal, .context-menu, .picker, .palette-backdrop');
      const overlay = blocked || document.querySelector('.prefs');
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const keys = keysRef.current;
      const take = (fn) => {
        e.preventDefault();
        fn();
      };
      if (e.key === 'Escape' && !overlay) keys.escape();
      else if (mod && e.shiftKey && k === 'p' && !blocked) take(() => paletteRef.current());
      else if (mod && e.shiftKey && k === 'o' && !blocked) take(() => paletteRef.current('repo'));
      else if (mod && e.shiftKey && k === 'h' && !blocked && repoRef.current) take(() => paletteRef.current('history'));
      else if (mod && !e.shiftKey && !e.altKey && k === 'p' && !blocked && repoRef.current)
        take(() => paletteRef.current('file'));
      else if (mod && e.key === ',' && !blocked) take(keys.prefs);
      else if (mod && e.key === '/' && !blocked) take(keys.shortcutsSheet);
      else if (mod && e.shiftKey && k === 't') take(keys.reopenTab);
      else if (mod && e.shiftKey && k === 'a' && !blocked) take(keys.tabsList);
      // Ctrl+Alt+1…9: the favorite repositories, in order.
      else if (mod && e.altKey && /^Digit[1-9]$/.test(e.code) && !blocked)
        take(() => keys.openFavorite(Number(e.code.slice(5)) - 1));
      else if (mod && k === 't' && !e.shiftKey) take(keys.newTab);
      else if (mod && k === 'w' && !e.shiftKey && !blocked) take(keys.closeTab);
      else if (mod && k === 'f' && !e.altKey && repoRef.current && !overlay) take(keys.openSearch);
      else if (mod && (e.key === '=' || e.key === '+')) take(keys.zoomIn);
      else if (mod && e.key === '-') take(keys.zoomOut);
      else if (mod && e.key === '0') take(keys.zoomReset);
      else if (!repoRef.current || overlay) {
        // The rest act on the open repository.
      } else if (mod && k === 'j' && !e.shiftKey) take(keys.toggleLeft);
      else if (mod && k === 'k' && !e.shiftKey) take(keys.toggleDetails);
      else if (mod && k === 'l' && !e.shiftKey) take(actRef.current.fetch);
      else if (mod && k === 'd' && !e.shiftKey && !typing) take(keys.diffTool);
      else if (mod && e.shiftKey && k === 's') take(() => actRef.current.stageAll());
      else if (mod && e.shiftKey && k === 'u') take(() => actRef.current.unstageAll());
      else if (mod && e.shiftKey && k === 'm') take(() => keys.wipEvent('octa:focus-commit'));
      else if (mod && k === 'b' && !e.shiftKey && !typing) take(() => actRef.current.createBranch());
      else if (mod && k === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) actRef.current.redo();
        else actRef.current.undo();
      } else if (mod && k === 'y' && !typing) take(actRef.current.redo);
      else if (mod && !e.altKey && !typing && e.key === 'Home') take(() => keys.edgeGraph(-1));
      else if (mod && !e.altKey && !typing && e.key === 'End') take(() => keys.edgeGraph(1));
      // Shift: along the commit's own line (its parent / its child).
      else if (!mod && !e.altKey && !typing && e.shiftKey && (e.key === 'ArrowDown' || k === 'j'))
        take(() => keys.stepTopo(1));
      else if (!mod && !e.altKey && !typing && e.shiftKey && (e.key === 'ArrowUp' || k === 'k'))
        take(() => keys.stepTopo(-1));
      else if (!mod && !e.altKey && !typing && (e.key === 'ArrowDown' || e.key === 'j')) take(() => keys.stepGraph(1));
      else if (!mod && !e.altKey && !typing && (e.key === 'ArrowUp' || e.key === 'k')) take(() => keys.stepGraph(-1));
      else if (!mod && !e.altKey && !e.shiftKey && !typing && e.key === 'ArrowRight') keys.fileRight(e);
      else if (!mod && !e.altKey && !e.shiftKey && !typing && e.key === 'ArrowLeft') keys.fileLeft(e);
      // S / U: stage or unstage the file that's open.
      else if (!mod && !e.altKey && !e.shiftKey && !typing && (k === 's' || k === 'u')) keys.stageKey(k, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keysRef, actRef, paletteRef, repoRef]);
}
