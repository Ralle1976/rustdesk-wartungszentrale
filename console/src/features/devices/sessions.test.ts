import { describe, expect, it } from 'vitest';
import { auditDeviceLink, EMPTY_SESSION_FILTER, SESSIONS_PER_PAGE, parseSessionFilter, sessionFilterValues } from './sessions';

describe('the filter of the sessions', () => {
  it('filter_narrowsNothingWithoutValues', () => {
    expect(parseSessionFilter(EMPTY_SESSION_FILTER)).toEqual({
      rustdeskId: undefined,
      zone: undefined,
      from: null,
      to: null,
      page: 1,
      limit: SESSIONS_PER_PAGE,
    });
  });

  it('filter_readsTheDeviceAndTheZone', () => {
    const filter = parseSessionFilter({ device: ' 234567890 ', zone: 'kunden', uuid: '', from: '', to: '' });
    expect([filter.rustdeskId, filter.zone]).toEqual(['234567890', 'kunden']);
    // A zone that the list does not know is no zone: the list is not narrowed by it.
    expect(parseSessionFilter({ ...EMPTY_SESSION_FILTER, zone: 'KUNDEN' }).zone).toBeUndefined();
  });

  it('filter_readsADayAsTheWholeDayOfTheZone', () => {
    const filter = parseSessionFilter({ ...EMPTY_SESSION_FILTER, from: '2026-12-03', to: '2026-12-04' });
    // The first instant of the day and the first instant after it, in the zone of the pages (MEZ in December).
    expect(filter.from?.toISOString()).toBe('2026-12-02T23:00:00.000Z');
    expect(filter.to?.toISOString()).toBe('2026-12-04T23:00:00.000Z');
  });

  it('filter_leavesOutWhatItCannotRead', () => {
    // A day the calendar does not have, and a text that is no day, name no bound.
    expect(parseSessionFilter({ ...EMPTY_SESSION_FILTER, from: '2026-02-30' }).from).toBeNull();
    expect(parseSessionFilter({ ...EMPTY_SESSION_FILTER, to: 'gestern' }).to).toBeNull();
  });

  it('filter_readsThePageOfTheList', () => {
    expect(parseSessionFilter(EMPTY_SESSION_FILTER, 3).page).toBe(3);
    expect(parseSessionFilter(EMPTY_SESSION_FILTER, 0).page).toBe(1);
    expect(parseSessionFilter(EMPTY_SESSION_FILTER, -2).page).toBe(1);
    expect(parseSessionFilter(EMPTY_SESSION_FILTER, 1.5).page).toBe(1);
  });

  it('filter_readsTheAddress', () => {
    expect(sessionFilterValues({ device: '234567890', zone: 'intern', from: '2026-12-03', to: '' })).toEqual({
      device: '234567890',
      zone: 'intern',
      uuid: '',
      from: '2026-12-03',
      to: '',
    });
    // A name that stands for several values takes the first; a name that is not there is empty.
    expect(sessionFilterValues({ device: ['234567890', '123456789'], zone: undefined }).device).toBe('234567890');
    expect(sessionFilterValues({}).zone).toBe('');
  });
});

describe('the link from a session to the audit log', () => {
  it('link_namesOneDeviceWithItsWholeIdentity', () => {
    // The ID alone lists every device that carries it: the reader of the audit log takes a device for exactly this
    // one only with its UUID and its zone, and the link brings all three.
    expect(auditDeviceLink('410200455', 'c3RhZ2VzLXNlc3MtMQ==', 'kunden')).toBe(
      '/audit?device=410200455&uuid=c3RhZ2VzLXNlc3MtMQ%3D%3D&zone=kunden',
    );
  });
});
