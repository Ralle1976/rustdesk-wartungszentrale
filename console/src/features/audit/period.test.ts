import { describe, expect, it } from 'vitest';
import { Refused } from '../auth/route';
import { periodOf } from './period';

describe('periodOf', () => {
  it('takes a day as the whole day in the zone of the pages, in winter and in summer time', () => {
    expect(periodOf({ from: '2026-12-03', to: '2026-12-03' })).toEqual({
      from: new Date('2026-12-02T23:00:00.000Z'),
      before: new Date('2026-12-03T23:00:00.000Z'),
      upTo: null,
    });
    expect(periodOf({ from: '2026-07-01', to: '2026-07-03' })).toEqual({
      from: new Date('2026-06-30T22:00:00.000Z'),
      before: new Date('2026-07-03T22:00:00.000Z'),
      upTo: null,
    });
  });

  it('reads a time without a zone in the zone of the pages, and one with a zone as the instant it names', () => {
    expect(periodOf({ from: '2026-12-03T10:30' })).toEqual({
      from: new Date('2026-12-03T09:30:00.000Z'),
      before: null,
      upTo: null,
    });
    expect(periodOf({ to: '2026-12-03T10:30' })).toEqual({
      from: null,
      before: null,
      upTo: new Date('2026-12-03T09:30:00.000Z'),
    });
    expect(periodOf({ to: '2026-12-03T10:30:00+02:00' })).toEqual({
      from: null,
      before: null,
      upTo: new Date('2026-12-03T08:30:00.000Z'),
    });
  });

  it('leaves out a bound that was not given', () => {
    expect(periodOf({})).toEqual({ from: null, before: null, upTo: null });
    expect(periodOf({ from: '  ', to: '' })).toEqual({ from: null, before: null, upTo: null });
  });

  it('refuses what is no date, a date the calendar does not have, and a form it could not read for sure', () => {
    const refused = [
      'letzten Montag',
      '03.12.2026',
      '2026-02-30',
      '2026-02-31',
      '2026-13-01',
      '2026-12-03 10:00',
      '2026-12-03T25:00:00Z',
      '2026-03-29T02:30',
    ];
    for (const value of refused) {
      expect(() => periodOf({ from: value }), value).toThrow(Refused);
    }
  });

  it('does not follow the zone of the server', () => {
    const zoneOfTheRun = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      expect(periodOf({ to: '2026-12-03' })).toEqual({
        from: null,
        before: new Date('2026-12-03T23:00:00.000Z'),
        upTo: null,
      });
    } finally {
      if (zoneOfTheRun === undefined) delete process.env.TZ;
      else process.env.TZ = zoneOfTheRun;
    }
  });
});

