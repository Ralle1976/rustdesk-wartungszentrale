// The result of the last action, shown by the list or by the form that caused it.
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
