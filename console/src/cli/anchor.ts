import type { Pool } from 'pg';
import type { FileAnchors } from '../features/ledger/anchors';
import { LedgerAlarm, verifyAlarm } from '../features/ledger/alarms';
import { LOCK_TIMEOUT_MS, createAnchor, verifyLedger } from '../features/ledger/ledger';

// The same lock as appendLedger() and the trigger ledger_entry_check (stage 2A): check, head and writing belong
// together under it, so that no append gets between them.
const LOCK = 'SELECT pg_advisory_xact_lock(20261125, 1)';

// Appends the current head to the anchor file. No ledger entry: an anchor changes nothing, it records the head.
export async function anchorCreate(pool: Pool, anchors: FileAnchors): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT_MS}ms'`);
    await client.query(LOCK);
    // A new anchor vouches for the whole chain: every hash, every link and the canonical form are verified first.
    // A chain that fails gets no anchor; the alarm goes to the operator.
    const alarm = verifyAlarm(await verifyLedger(client));
    if (alarm) throw new LedgerAlarm(alarm);
    // createAnchor makes an anchor only on a sound chain and refuses four cases: a chain with entries and no anchor, a
    // chain that differs from the newest anchor (it ends before it, or another entry stands at the anchor's number), a
    // chain with a gap, and an anchor that is no anchor by the rules of isAnchor. It reads the source within
    // ANCHOR_TIMEOUT_MS: a source that hangs ends the command after five seconds, not never.
    const anchor = await createAnchor(client, anchors);
    await anchors.append(anchor);
    await client.query('COMMIT');
    client.release();
    return `Kettenstand angehängt: Eintrag ${anchor.seq}, Hash ${anchor.hash}, ${anchor.count} Einträge (${anchor.createdAt}).`;
  } catch (error) {
    // Ends the transaction and frees the lock also when the source or the file failed.
    let usable = true;
    await client.query('ROLLBACK').catch(() => {
      usable = false;
    });
    client.release(!usable);
    throw error;
  }
}
