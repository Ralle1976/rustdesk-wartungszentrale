'use client';

// Sends a same-origin fetch POST (form POSTs carry Origin: null under Referrer-Policy: no-referrer) and reloads sign-in.
export function SignOut() {
  const signOut = async (): Promise<void> => {
    const answer = await fetch('/abmelden', { method: 'POST' });
    if (answer.ok) window.location.href = '/anmeldung';
  };

  return (
    <button type="button" className="btn-sm" onClick={signOut}>
      Abmelden
    </button>
  );
}
