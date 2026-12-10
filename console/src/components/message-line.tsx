// The result of the last action, shown by the list or by the form that caused it. One line for every page that
// reports what an action did, so that an error and a notice read the same everywhere.
export type Message = { kind: 'error' | 'notice'; text: string };

export function messageLine(message: Message | null) {
  if (!message) return null;
  return message.kind === 'error' ? (
    <p className="fehler" role="alert">
      {message.text}
    </p>
  ) : (
    <p className="erfolg" role="status">
      {message.text}
    </p>
  );
}
