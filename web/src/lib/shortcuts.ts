import { useEffect, useRef } from 'react';

/** True when a key press belongs to whatever has focus: text fields, menus, editors, the drawing page. */
export function typingInto(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], .cm-editor, math-field, .ink, [role=dialog], dialog');
}

/** Single-key shortcuts that never fire while the student is typing or holding a modifier key. */
export function useShortcuts(keys: Record<string, () => void>, enabled = true) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || typingInto(e.target)) return;
      const run = latest.current[e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
