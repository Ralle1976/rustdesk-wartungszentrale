import { describe, expect, it } from 'vitest';
import { inputOutcome, sessionNote, statusMessage, READER_REFUSED, readerLine, type DeskSession} from './deskSession';

const STATUSES = ['offline', 'connecting', 'online', 'reconnecting'] as const;

// Every state the line can be in, crossed with "address of the gateway known" and "reader at the desk".
const ALL: DeskSession[] = STATUSES.flatMap((status) => [false, true].flatMap((hasGateway) => [false, true].map(
  (readOnly) => ({ status, hasGateway, readOnly }),
)));

describe('what becomes of an input at the desk', () => {
  it('is sent only while the line is up', () => {
    expect(inputOutcome({ status: 'online', hasGateway: true, readOnly: false })).toBe('gesendet');
    for (const status of ['offline', 'connecting', 'reconnecting'] as const) {
      expect(inputOutcome({ status, hasGateway: true, readOnly: false })).toBe('vorgemerkt, bis die Leitung steht');
    }
  });

  it('is not sent without a session, whatever the transport reports', () => {
    for (const status of STATUSES) {
      expect(inputOutcome({ status, hasGateway: false, readOnly: false })).toBe('nicht gesendet: keine Sitzung verbunden');
    }
  });

  it('is refused for a reader, on a line that is up as well', () => {
    for (const session of ALL.filter((candidate) => candidate.readOnly)) {
      expect(inputOutcome(session)).toBe('nicht ausgeführt: Ihre Rolle darf nicht fernsteuern');
    }
  });

  it('is called "gesendet" only where the status line says that inputs go to the session', () => {
    for (const session of ALL) {
      const sent = inputOutcome(session) === 'gesendet';
      expect(statusMessage(session).includes('gehen an die Sitzung'), statusMessage(session)).toBe(sent);
      expect(sessionNote(session).includes('Eingaben gehen an die Sitzung'), sessionNote(session)).toBe(sent);
    }
  });

  it('is named in every status line, so nobody has to guess', () => {
    for (const session of ALL) {
      expect(statusMessage(session)).toContain('Beispieldaten');
    }
  });
});

describe('readerLine', () => {
  it('names what was asked for and that the role did not let it reach a machine', () => {
    expect(readerLine('Befehl: Strg+Alt+Entf')).toBe(`Befehl: Strg+Alt+Entf ${READER_REFUSED}`);
  });
});
