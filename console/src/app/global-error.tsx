'use client';

// The page of an error that broke the build of a page. It replaces the root layout, so it
// brings its own html and body. It speaks German, it carries no inline style, and the link
// works even when the script does not run.
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="de">
      <body>
        <main>
          <h1>Die Seite hat nicht geladen</h1>
          <p>Ein Fehler hat den Aufbau der Seite abgebrochen. Bitte erneut versuchen.</p>
          <p>
            <a href="/geraete">Zur Übersicht</a>
          </p>
          <p>
            <button type="button" onClick={() => reset()}>
              Erneut versuchen
            </button>
          </p>
        </main>
      </body>
    </html>
  );
}
