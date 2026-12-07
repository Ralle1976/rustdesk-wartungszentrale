import type { TransportStatus } from './rustdeskTransport';

// What the desk knows about the line to the far machine at the moment of an input.
export type DeskSession = {
  status: TransportStatus;
  hasGateway: boolean;
  readOnly: boolean;
};

export const READER_REFUSED = 'nicht ausgeführt: Ihre Rolle darf nicht fernsteuern';

// The line a refused input leaves: what was asked for, and that it did not reach a machine.
export const readerLine = (what: string): string => `${what} ${READER_REFUSED}`;

// The one place that says what becomes of an input. Room, status line and protocol quote from here, so they
// cannot tell different stories about the same keystroke.
export function inputOutcome(session: DeskSession): string {
  if (session.readOnly) return READER_REFUSED;
  if (!session.hasGateway) return 'nicht gesendet: keine Sitzung verbunden';
  return session.status === 'online' ? 'gesendet' : 'vorgemerkt, bis die Leitung steht';
}

// The same truth in a few words, for the line above the protocol panel.
export function sessionNote(session: DeskSession): string {
  if (session.readOnly) return 'Nur lesen · Fernsteuerung ist für Ihre Rolle gesperrt';
  if (!session.hasGateway) return 'Keine Sitzung · Eingaben werden nicht gesendet';
  if (session.status === 'online') return 'Sitzung verbunden · Eingaben gehen an die Sitzung';
  if (session.status === 'connecting' || session.status === 'reconnecting') return 'Verbindung wird aufgebaut · Eingaben warten';
  return 'Sitzung getrennt · Eingaben warten';
}

// The status line under the room: what the inputs do right now.
export function statusMessage(session: DeskSession): string {
  const samples = 'Geräte, Lastwerte und Protokoll sind Beispieldaten.';
  if (session.readOnly) return `Nur lesen: Ihre Rolle darf nicht fernsteuern, gesendet wird nichts. ${samples}`;
  if (!session.hasGateway) {
    return `Keine Sitzung verbunden: Tasten, Tastfeld und Schnellbefehle werden nicht gesendet. ${samples}`;
  }
  if (session.status === 'online') {
    return `Sitzung verbunden: Tasten, Tastfeld und Schnellbefehle gehen an die Sitzung. ${samples}`;
  }
  if (session.status === 'connecting' || session.status === 'reconnecting') {
    return `Die Verbindung zur Sitzung wird aufgebaut, Eingaben warten. ${samples}`;
  }
  return `Sitzung getrennt: Eingaben werden vorgemerkt und gehen heraus, sobald die Leitung steht. ${samples}`;
}
