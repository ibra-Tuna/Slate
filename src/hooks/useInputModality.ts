import { useEffect } from 'react';

/**
 * Tracks whether the user is navigating with a pointer or the keyboard so focus rings only
 * appear for keyboard navigation. Text inputs still receive focus on click, but the global
 * `html[data-input-modality="pointer"]` rule suppresses the visible ring until a navigation
 * key is pressed.
 */
export function useInputModality() {
  useEffect(() => {
    const root = document.documentElement;
    const set = (mode: 'pointer' | 'keyboard') => {
      if (root.dataset.inputModality !== mode) root.dataset.inputModality = mode;
    };
    const onPointer = () => set('pointer');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End' || event.key === 'Escape') {
        set('keyboard');
      }
    };
    set('keyboard');
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
}
