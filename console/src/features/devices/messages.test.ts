import { describe, expect, it } from 'vitest';
import samples from '../../../tests/fixtures/stage-1-samples.json';
import { alarmSchema, connectionSchema, fileCount, fileSchema, heartbeatSchema, parseDeviceJson, sysinfoSchema } from './messages';

// A recorded message as text, parsed the way the device interface parses it.
const message = (sample: object) => parseDeviceJson(JSON.stringify(sample));

describe('parseDeviceJson', () => {
  it('parseDeviceJson_keepsEveryDigitOfANumber', () => {
    expect(parseDeviceJson('{"session_id":1843028301122343700,"conn_id":853,"ratio":1.5,"power":1e3}')).toEqual({
      session_id: '1843028301122343700', conn_id: '853', ratio: '1.5', power: '1e3',
    });
  });

  it('parseDeviceJson_leavesEverythingElse', () => {
    expect(parseDeviceJson('{"a":"42","b":true,"c":null,"d":[1,"1"],"e":{"f":0}}'))
      .toEqual({ a: '42', b: true, c: null, d: ['1', '1'], e: { f: '0' } });
  });

  it('parseDeviceJson_refusesWhatIsNotJson', () => {
    expect(() => parseDeviceJson('')).toThrow(SyntaxError);
    expect(() => parseDeviceJson('not json')).toThrow(SyntaxError);
    expect(() => parseDeviceJson('{"a":1,}')).toThrow(SyntaxError);
  });
});

describe('device schemas', () => {
  it('schemas_acceptTheRecordedMessages', () => {
    expect(heartbeatSchema.parse(message(samples.heartbeat))).toEqual({ id: '123456789', uuid: samples.heartbeat.uuid, ver: '1005030' });
    expect(sysinfoSchema.parse(message(samples.sysinfo))).toEqual({
      id: '123456789', uuid: samples.sysinfo.uuid, hostname: 'PC-KUNDE-01', os: 'windows / Windows 11 Pro - 11 (26200)',
      cpu: 'Intel(R) Core(TM) i5-8500 CPU @ 3.00GHz', memory: '16GB', username: 'benutzer',
    });
    expect(connectionSchema.parse(message(samples.audit_new))).toEqual({
      id: '234567890', uuid: samples.audit_new.uuid, conn_id: '853', session_id: '0',
      nonce: '64bf0d9f-b656-43de-9100-ed1ac80e386d', action: 'new', ip: '203.0.113.10',
    });
    // session_id is beyond what a JavaScript number carries: every digit as the device sent it.
    expect(connectionSchema.parse(message(samples.audit_close))).toMatchObject({ session_id: '1843028301122343700', action: 'close' });
    expect(connectionSchema.parse(message(samples.audit_close))).not.toHaveProperty('ip');
  });

  it('schemas_keepOnlyKnownFields', () => {
    // A client may add options to the inventory, and one of them can be a password.
    const inventory = message({ ...samples.sysinfo, 'preset-address-book-password': 'geheim', note: 'x' });
    expect(Object.keys(sysinfoSchema.parse(inventory)).sort()).toEqual(['cpu', 'hostname', 'id', 'memory', 'os', 'username', 'uuid']);
    expect(heartbeatSchema.parse(message({ ...samples.heartbeat, conns: [853] }))).toEqual({ id: '123456789', uuid: samples.heartbeat.uuid, ver: '1005030' });
  });

  it('schemas_acceptWhatIsMissingAndRefuseOtherTypes', () => {
    expect(heartbeatSchema.safeParse({ id: '1', uuid: 'u' }).success).toBe(true);
    // A Windows PC reports no user before the login.
    expect(sysinfoSchema.safeParse({ id: '1', uuid: 'u', username: '' }).success).toBe(true);
    // The client sends only new and close (connection.rs): another action is not its report.
    expect(connectionSchema.safeParse({ id: '1', uuid: 'u', action: 'later' }).success).toBe(false);
    for (const broken of [{ id: '', uuid: 'u' }, { id: '1' }, { id: '1', uuid: 'u', ver: 'x'.repeat(33) }]) {
      expect(heartbeatSchema.safeParse(broken).success).toBe(false);
    }
    // hostname is a field of the inventory. The heartbeat drops a field it does not know, so the inventory has to refuse it.
    expect(sysinfoSchema.safeParse({ id: '1', uuid: 'u', hostname: 5 }).success).toBe(false);
    expect(fileSchema.safeParse({ id: '1', uuid: 'u', is_file: 'yes' }).success).toBe(false);
  });

  it('schemas_keepToTheFormOfIdAndUuid', () => {
    // The same rules as the CHECK constraints of the migration: digits only, Base64 characters only, with their lengths.
    expect(heartbeatSchema.safeParse({ id: '1'.repeat(20), uuid: `${'A'.repeat(199)}=` }).success).toBe(true);
    for (const broken of [
      { id: 'abc', uuid: 'u' }, { id: '1'.repeat(21), uuid: 'u' }, { id: ' 1', uuid: 'u' },
      { id: '1', uuid: 'hat ein Leerzeichen' }, { id: '1', uuid: 'ü' }, { id: '1', uuid: 'u'.repeat(201) },
    ]) {
      expect(heartbeatSchema.safeParse(broken).success).toBe(false);
    }
  });

  it('schemas_keepToTheFormOfWhatReachesTheChain', () => {
    // What reaches the chain has the form the client 1.5.3 sends (src/server/connection.rs). Anything else would be
    // text of the sender in a chain that cannot be deleted: the report is refused.
    for (const broken of [
      { conn_id: 'a' }, { conn_id: '-1' }, { conn_id: '1e3' }, { session_id: '1.5' }, { nonce: 'n' }, { nonce: 'zwei Worte' },
      { nonce: '64bf0d9f-b656-43de-9100-ed1ac80e386d ' }, { action: 'New' }, { action: 7 }, { conn_id: '1'.repeat(21) },
    ]) {
      expect(connectionSchema.safeParse({ id: '1', uuid: 'u', ...broken }).success).toBe(false);
    }
    // conn_id is a u64 of the client: twenty digits are the most, and still a number of the client.
    expect(connectionSchema.safeParse({ id: '1', uuid: 'u', conn_id: '1'.repeat(20) }).success).toBe(true);
    // A number the client sent as a JSON number is its source text by now, and the UUID may come in upper case.
    const numbers = message({ id: '1', uuid: 'u', conn_id: 853, session_id: 0, nonce: samples.audit_new.nonce });
    expect(connectionSchema.parse(numbers))
      .toEqual({ id: '1', uuid: 'u', conn_id: '853', session_id: '0', nonce: samples.audit_new.nonce });
    expect(connectionSchema.safeParse({ id: '1', uuid: 'u', nonce: '64BF0D9F-B656-43DE-9100-ED1AC80E386D' }).success).toBe(true);
    // The type of a file report is a code: 0 or 1. peer_id is the ID the controller gave: digits, or an address with a port.
    for (const broken of [{ type: 'file' }, { type: '1e3' }, { type: '1234' }, { nonce: 'f1' }]) {
      expect(fileSchema.safeParse({ id: '1', uuid: 'u', ...broken }).success).toBe(false);
    }
    expect(fileSchema.parse(message({ id: '1', uuid: 'u', type: 0, peer_id: '500752214' })))
      .toEqual({ id: '1', uuid: 'u', type: '0', peer_id: '500752214' });
    expect(fileSchema.parse(message({ id: '1', uuid: 'u', type: 1, peer_id: '198.51.100.5:21118' })))
      .toEqual({ id: '1', uuid: 'u', type: '1', peer_id: '198.51.100.5:21118' });
    // The type of an alarm report is a code too, 10 among them.
    for (const broken of [{ typ: 'x' }, { typ: 'pw' }, { nonce: 'a1' }]) {
      expect(alarmSchema.safeParse({ id: '1', uuid: 'u', ...broken }).success).toBe(false);
    }
    expect(alarmSchema.parse(message({ id: '1', uuid: 'u', typ: 10 }))).toEqual({ id: '1', uuid: 'u', typ: '10' });
  });

  it('schemas_keepHowASessionWasAuthorised', () => {
    // The third report goes out after a successful login and carries no action (connection.rs): it is the proof that the
    // session was authorised, and how. The report with the action new only says that a connection knocked.
    const authorised = message({
      id: '234567890', uuid: samples.audit_new.uuid, conn_id: 853, session_id: 0, nonce: samples.audit_new.nonce,
      peer: ['500752214', 'Admin-PC'], type: 0, primary_auth: 2, two_factor: 1,
    });
    expect(connectionSchema.parse(authorised)).toEqual({
      id: '234567890', uuid: samples.audit_new.uuid, conn_id: '853', session_id: '0', nonce: samples.audit_new.nonce,
      type: '0', primary_auth: '2', two_factor: '1', peer: '500752214',
    });
    // The controller is kept as its ID alone: the name is text of the other side and is nowhere in the output.
    expect(JSON.stringify(connectionSchema.parse(authorised))).not.toContain('Admin');
    // A pair whose first element is no ID, or anything but a pair: no peer, and the report passes all the same.
    for (const peer of [['Max Mustermann', 'x'], 'x', 7]) {
      expect(connectionSchema.safeParse({ id: '1', uuid: 'u', peer }).success).toBe(true);
      expect(connectionSchema.parse({ id: '1', uuid: 'u', peer }).peer).toBeUndefined();
    }
    // Codes of the client only: small digit codes (three digits at most), open to new kinds of session.
    expect(connectionSchema.parse(message({ id: '1', uuid: 'u', type: 5, primary_auth: 7 }))).toEqual({ id: '1', uuid: 'u', type: '5', primary_auth: '7' });
    expect(connectionSchema.parse(message({ id: '1', uuid: 'u', type: 12 }))).toEqual({ id: '1', uuid: 'u', type: '12' });
    for (const broken of [{ type: 'remote' }, { type: 'x' }, { type: 1234 }, { primary_auth: 1234 }, { two_factor: 'x' }]) {
      expect(connectionSchema.safeParse(message({ id: '1', uuid: 'u', ...broken })).success).toBe(false);
    }
    // The knock carries none of the new fields and passes as before.
    expect(connectionSchema.parse(message(samples.audit_new))).toEqual({
      id: '234567890', uuid: samples.audit_new.uuid, conn_id: '853', session_id: '0',
      nonce: '64bf0d9f-b656-43de-9100-ed1ac80e386d', action: 'new', ip: '203.0.113.10',
    });
  });

  it('schemas_leaveOutWhatNamesTheOtherSideWhenItHasAnotherForm', () => {
    // peer_id is the ID the controller gave, text of the other side. Of another form it is left out, and the report
    // passes: the field is not stored anyway (decision 39).
    for (const peer_id of ['Max Mustermann', 'abc', 'id@host', '1'.repeat(65), 7, null, true, [1], {}]) {
      expect(fileSchema.safeParse({ id: '1', uuid: 'u', peer_id }).success).toBe(true);
      expect(fileSchema.parse({ id: '1', uuid: 'u', peer_id }).peer_id).toBeUndefined();
    }
    // The same for the reference of an audit, by both reports that carry it. A value that is no string used to fail
    // the whole report.
    for (const conn_audit_ref of [null, 7, true, [1], {}]) {
      expect(connectionSchema.safeParse({ id: '1', uuid: 'u', conn_audit_ref }).success).toBe(true);
      expect(connectionSchema.parse({ id: '1', uuid: 'u', conn_audit_ref }).conn_audit_ref).toBeUndefined();
      expect(alarmSchema.safeParse({ id: '1', uuid: 'u', conn_audit_ref }).success).toBe(true);
      expect(alarmSchema.parse({ id: '1', uuid: 'u', conn_audit_ref }).conn_audit_ref).toBeUndefined();
    }
  });

  it('schemas_keepAReferenceOfAnAuditOnlyAsAnIdentifier', () => {
    const reference = { id: '1', uuid: 'u', conn_audit_ref: 'ref-7391.abc:ID_1' };
    // Letters, digits and . _ : -, one to 64 of them: kept, by both reports that carry a reference.
    expect(connectionSchema.parse(reference).conn_audit_ref).toBe('ref-7391.abc:ID_1');
    expect(alarmSchema.parse(reference).conn_audit_ref).toBe('ref-7391.abc:ID_1');
    // Anything else is left out, however long, and the report passes all the same.
    for (const conn_audit_ref of ['', 'zwei Worte', 'a'.repeat(65), 'ref;7391', 'Verweis/7391', 'ü']) {
      expect(connectionSchema.parse({ ...reference, conn_audit_ref }).conn_audit_ref).toBeUndefined();
    }
    expect(connectionSchema.safeParse({ ...reference, conn_audit_ref: 'x'.repeat(500) }).success).toBe(true);
  });
});

describe('fileCount', () => {
  it('fileCount_readsTheCountAndNothingElse', () => {
    expect(fileCount('{"ip":"203.0.113.10","name":"Admin","num":3,"files":[["a.txt",10]]}')).toBe('3');
    expect(fileCount('{"files":[]}')).toBeUndefined();
    expect(fileCount('not json')).toBeUndefined();
    expect(fileCount(undefined)).toBeUndefined();
    // The count reaches the chain (anzahl_dateien). num is text of the device, so only digits are taken: any other
    // text went in under this name before.
    for (const num of ['abc', '1e3', '-1', '1.5', '', 'x'.repeat(10_000)]) {
      expect(fileCount(`{"num":"${num}"}`)).toBeUndefined();
    }
    expect(fileCount('[1]')).toBeUndefined();
    expect(fileCount('{"num":1e3}')).toBeUndefined();
    // Zero is a count, and nine digits are the longest.
    expect(fileCount('{"num":"0"}')).toBe('0');
    expect(fileCount('{"num":"999999999"}')).toBe('999999999');
  });
});
