import { afterEach, describe, expect, it } from 'vitest';
import { displayZoneLabel, displayDay, formatDateInput, formatDay, formatMinute, formatPageTime, instantInDisplayZone } from './pageTime';

const zoneOfTheRun = process.env.TZ;

// The zone of the process is what a formatter without a zone would follow; these tests must not.
afterEach(() => {
  if (zoneOfTheRun === undefined) delete process.env.TZ;
  else process.env.TZ = zoneOfTheRun;
});

describe('formatPageTime', () => {
  it('shows the instant in the zone of the pages, in winter and in summer time', () => {
    expect(formatPageTime('2026-12-03T02:52:58Z')).toBe('03.12.2026, 03:52:58');
    expect(formatPageTime('2026-07-01T02:52:58Z')).toBe('01.07.2026, 04:52:58');
    expect(formatPageTime('2026-12-02T23:00:00Z')).toBe('03.12.2026, 00:00:00');
    expect(formatPageTime('2026-12-02T22:59:59Z')).toBe('02.12.2026, 23:59:59');
  });

  it('does not follow the zone of the runtime', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(formatPageTime('2026-12-03T02:52:58Z')).toBe('03.12.2026, 03:52:58');
    process.env.TZ = 'America/Los_Angeles';
    expect(formatPageTime('2026-12-03T02:52:58Z')).toBe('03.12.2026, 03:52:58');
  });
});

describe('formatMinute', () => {
  it('shows the instant to the minute, in winter and in summer time', () => {
    expect(formatMinute('2026-12-03T02:52:58Z')).toBe('03.12.2026, 03:52');
    expect(formatMinute('2026-07-01T02:52:58Z')).toBe('01.07.2026, 04:52');
  });

  it('does not follow the zone of the runtime', () => {
    process.env.TZ = 'America/Los_Angeles';
    expect(formatMinute('2026-12-03T02:52:58Z')).toBe('03.12.2026, 03:52');
  });
});

describe('formatDateInput', () => {
  it('turns the value of a date field into the order it is read in', () => {
    expect(formatDateInput('2026-12-03')).toBe('03.12.2026');
  });

  it('leaves what is not a date field value as it is', () => {
    expect(formatDateInput('')).toBe('');
    expect(formatDateInput('letzten Montag')).toBe('letzten Montag');
  });
});

describe('formatDay', () => {
  it('names the calendar day of an instant in the zone, in winter and in summer time', () => {
    expect(formatDay('2026-12-02T23:00:00Z')).toBe('03.12.2026');
    expect(formatDay('2026-12-02T22:59:59Z')).toBe('02.12.2026');
    expect(formatDay('2026-07-01T02:52:58Z')).toBe('01.07.2026');
    expect(formatDay(new Date('2026-06-30T22:00:00.000Z'))).toBe('01.07.2026');
  });

  it('does not follow the zone of the runtime', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(formatDay('2026-12-02T23:00:00Z')).toBe('03.12.2026');
  });

  it('names no day for a text that is no instant', () => {
    expect(formatDay('neulich')).toBeNull();
  });
});

describe('displayDay', () => {
  it('is the whole day in the zone, in winter and in summer time', () => {
    expect(displayDay(2026, 12, 3)).toEqual({
      start: new Date('2026-12-02T23:00:00.000Z'),
      end: new Date('2026-12-03T23:00:00.000Z'),
    });
    expect(displayDay(2026, 7, 1)).toEqual({
      start: new Date('2026-06-30T22:00:00.000Z'),
      end: new Date('2026-07-01T22:00:00.000Z'),
    });
  });

  it('counts the days the clock is turned as the zone counts them: 23 and 25 hours', () => {
    const toSummer = displayDay(2026, 3, 29);
    const toWinter = displayDay(2026, 10, 25);
    expect(toSummer).toEqual({
      start: new Date('2026-03-28T23:00:00.000Z'),
      end: new Date('2026-03-29T22:00:00.000Z'),
    });
    expect(toWinter).toEqual({
      start: new Date('2026-10-24T22:00:00.000Z'),
      end: new Date('2026-10-25T23:00:00.000Z'),
    });
  });

  it('ends the last day of a year in the next one', () => {
    expect(displayDay(2026, 12, 31)?.end).toEqual(new Date('2026-12-31T23:00:00.000Z'));
  });

  it('has no day the calendar does not have', () => {
    expect(displayDay(2026, 2, 31)).toBeNull();
    expect(displayDay(2027, 2, 29)).toBeNull();
    expect(displayDay(2026, 13, 1)).toBeNull();
    expect(displayDay(2024, 2, 29)).not.toBeNull();
  });

  it('does not follow the zone of the runtime', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(displayDay(2026, 12, 3)?.start).toEqual(new Date('2026-12-02T23:00:00.000Z'));
  });
});

describe('instantInDisplayZone', () => {
  it('is the instant of a wall-clock time in winter and in summer time', () => {
    expect(instantInDisplayZone(2026, 12, 3, 10, 30)).toEqual(new Date('2026-12-03T09:30:00.000Z'));
    expect(instantInDisplayZone(2026, 7, 1, 10, 30, 15)).toEqual(new Date('2026-07-01T08:30:15.000Z'));
  });

  it('has no hour the zone skips; an hour that comes twice is the later one', () => {
    expect(instantInDisplayZone(2026, 3, 29, 2, 30)).toBeNull();
    expect(instantInDisplayZone(2026, 10, 25, 2, 30)).toEqual(new Date('2026-10-25T01:30:00.000Z'));
  });
});

describe('displayZoneLabel', () => {
  it('names the one zone an instant lies in', () => {
    expect(displayZoneLabel('2026-12-03T16:49:46.000Z')).toBe('MEZ');
    expect(displayZoneLabel('2026-07-01T08:30:15.000Z')).toBe('MESZ');
  });
});
