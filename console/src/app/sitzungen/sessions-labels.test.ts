import { describe, expect, it } from 'vitest';
import { describeSessionFilter, durationText, humanDuration, sessionState, zoneLabel } from './sessions-labels';

describe('the words of the sessions page', () => {
  it('zone_isNamedAsTheListNamesIt', () => {
    expect([zoneLabel('kunden'), zoneLabel('intern'), zoneLabel('sonstige')]).toEqual(['Kunden', 'Intern', 'sonstige']);
  });

  it('duration_isReadInSecondsMinutesAndHours', () => {
    expect([humanDuration(0), humanDuration(45), humanDuration(90)]).toEqual(['0 Sek.', '45 Sek.', '1 Min.']);
    expect([humanDuration(3600), humanDuration(3720), humanDuration(7380)]).toEqual([
      '1 Std. 0 Min.',
      '1 Std. 2 Min.',
      '2 Std. 3 Min.',
    ]);
  });

  it('duration_ofAnOpenSessionIsNotAZero', () => {
    expect(durationText(null, null)).toBe('noch offen');
    expect(durationText(null, false)).toBe('—');
    expect(durationText(120, true)).toBe('2 Min.');
  });

  it('state_namesTheThreeStatesOfASession', () => {
    expect(sessionState(true)).toEqual({ label: 'beendet', tone: 'ok' });
    expect(sessionState(null)).toEqual({ label: 'noch offen', tone: 'warn' });
    expect(sessionState(false)).toEqual({ label: 'ohne Ende', tone: 'danger' });
  });

  it('filter_isNamedInWords', () => {
    expect(describeSessionFilter({ device: '', zone: '', uuid: '', from: '', to: '' })).toEqual([]);
    expect(
      describeSessionFilter({ device: '234567890', zone: 'intern', uuid: '', from: '2026-12-03', to: '2026-12-04' }),
    ).toEqual([
      { label: 'Gerät', value: '234567890' },
      { label: 'Zone', value: 'Intern' },
      { label: 'Von', value: '03.12.2026' },
      { label: 'Bis', value: '04.12.2026' },
    ]);
  });
});
