import type { AuditEntryView } from '../../features/audit/service';
import { roleLabel } from '../../features/auth/keyrule';
import { ScrollingTable } from '../../components/scrolling-table';
import { actorName, describeEntry } from './auditLabels';
import { formatPageTime } from '../../lib/pageTime';
import styles from './audit.module.css';

// The same page of entries twice: a table from 721px up and one block per entry below that. The style sheet decides
// which of the two shows, so that the first paint has the right one and no script measures the window.
export function AuditEntryList({ entries }: { entries: AuditEntryView[] }) {
  return (
    <>
      <div className={styles.tableView}>
        <ScrollingTable>
          <table>
            <thead>
              <tr>
                <th scope="col">Nr.</th>
                <th scope="col">Zeitpunkt</th>
                <th scope="col">Ereignis</th>
                <th scope="col">Ausgeführt von</th>
                <th scope="col">Gerät</th>
                <th scope="col">Hash</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const text = describeEntry(entry);
                return (
                  <tr key={entry.seq}>
                    <td className={styles.mono}>#{entry.seq}</td>
                    <td>
                      <Time iso={entry.createdAt} stacked />
                    </td>
                    <td className={styles.eventCell}>
                      <div className="cell-primary">{text.text}</div>
                      {/* The kind of the entry lives in the filter, not in a pill on all twenty-five rows: the
                          same word on every line named no entry among them. */}
                      <div className={styles.entryLine}>
                        <code className={styles.mono} title={entry.actionType}>
                          {entry.actionType}
                        </code>
                      </div>
                      {text.detail ? <div className="cell-sub">{text.detail}</div> : null}
                      {entry.assignBatchLine ? <div className="cell-sub">{entry.assignBatchLine}</div> : null}
                      {entry.assignEffectLine ? <div className="cell-sub">{entry.assignEffectLine}</div> : null}
                    </td>
                    <td>
                      <div className="cell-primary">{actorName(entry)}</div>
                      {entry.actorRole ? <div className="cell-sub">{roleLabel(entry.actorRole)}</div> : null}
                    </td>
                    <td className={styles.mono}>{entry.deviceRef ?? '—'}</td>
                    <td>
                      <div className={`cell-sub ${styles.mono}`} title={entry.hash}>
                        {entry.hash.slice(0, 16)}…
                      </div>
                      <Details payload={entry.payload} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollingTable>
      </div>

      <ul className={styles.blockView}>
        {entries.map((entry) => {
          const text = describeEntry(entry);
          return (
            <li key={entry.seq} className={styles.block}>
              <div className={styles.blockHead}>
                <Time iso={entry.createdAt} />
                <span>
                  Nr. <span className={styles.mono}>{entry.seq}</span>
                </span>
              </div>
              <p className={styles.blockText}>{text.text}</p>
              {text.detail ? <p className={styles.blockDetail}>{text.detail}</p> : null}
              {entry.assignBatchLine ? <p className={styles.blockDetail}>{entry.assignBatchLine}</p> : null}
              {entry.assignEffectLine ? <p className={styles.blockDetail}>{entry.assignEffectLine}</p> : null}
              <dl className={styles.blockList}>
                <dt>Ausgeführt von</dt>
                <dd>
                  {actorName(entry)}
                  {entry.actorRole ? ` (${roleLabel(entry.actorRole)})` : ''}
                </dd>
                <dt>Gerät</dt>
                <dd className={styles.mono}>{entry.deviceRef ?? '—'}</dd>
                <dt>Aktion</dt>
                <dd>
                  <code className={styles.mono}>{entry.actionType}</code>
                  <Details payload={entry.payload} />
                </dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// The time as every page writes it, or for the table with the date above the time (see .timeLine).
function Time({ iso, stacked = false }: { iso: string; stacked?: boolean }) {
  const [day, clock] = formatPageTime(iso).split(', ');
  return (
    <time className={styles.mono} dateTime={iso}>
      {stacked ? (
        <>
          <span className={styles.timeLine}>{day}</span>
          <span className={styles.timeLine}>{clock}</span>
        </>
      ) : (
        <>
          {day}, {clock}
        </>
      )}
    </time>
  );
}

function Details({ payload }: { payload: Record<string, unknown> }) {
  return (
    <details className="payload-details">
      <summary>Gespeicherte Details (JSON)</summary>
      <pre className="code-block">{JSON.stringify(payload, null, 2)}</pre>
    </details>
  );
}
