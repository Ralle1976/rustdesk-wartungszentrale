import { useEffect, useRef } from 'react';

type Wanted = { id: string; state?: string };

// Puts the focus on the element with this id once it is on the page and free to take it, and where a state is given
// (its data-state) once it shows that state. A row renders the button of the new state only after the list is read
// again, and the button is disabled while the action runs: a focus set a frame later meets the old button or a
// disabled one and is lost with it. The effect runs after every rendering and waits for the button.
export function useFocusWhenReady(): (id: string, state?: string) => void {
  const wanted = useRef<Wanted | null>(null);

  useEffect(() => {
    if (!wanted.current) return;
    const el = document.getElementById(wanted.current.id) as HTMLButtonElement | null;
    if (!el || el.disabled) return;
    if (wanted.current.state !== undefined && el.dataset.state !== wanted.current.state) return;
    wanted.current = null;
    el.focus();
  });

  return (id, state) => {
    wanted.current = { id, state };
  };
}
