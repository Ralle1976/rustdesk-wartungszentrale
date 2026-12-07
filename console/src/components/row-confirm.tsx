'use client';

// The second step of an action in a row: the question and two buttons stand in place of the action until it is
// answered. The confirm button takes the focus when the question opens, so that the key that opened it does not also
// answer it. What happens to the focus afterwards is the business of the page: it knows the button that asked.
export function RowConfirm({
  label,
  question,
  busy,
  onConfirm,
  onCancel,
}: {
  label: string;
  question: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="row-confirm" role="group" aria-label="Bestätigung erforderlich">
      <div className="cell-sub">{question}</div>
      <div className="inline-actions">
        <button type="button" className="btn-danger btn-sm" autoFocus disabled={busy} onClick={onConfirm}>
          {label}
        </button>
        <button type="button" className="btn-sm" disabled={busy} onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </div>
  );
}
