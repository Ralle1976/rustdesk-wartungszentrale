'use client';
import { useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import { messageLine, type Message } from '../../components/message-line';

type Props = {
  // Reads the list again, so that a waiting device can be assigned to the customer that was just made.
  onCreated: () => Promise<void>;
};

// The form that makes a customer for the customer zone. It holds its own fields and its own answer: the message of
// the list must not read like the answer of this form.
export function DevicesTenantForm({ onCreated }: Props) {
  const [name, setName] = useState('');
  // As with the invitation: the hint is for a field that was written in and emptied again.
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!name.trim()) return;
    setMessage(null);
    setBusy(true);
    try {
      const res = await postAdminAction<{ ledgerSeq: string; tenant: { name: string } }>('/api/admin/devices', {
        action: 'create_tenant',
        name: name.trim(),
        contractStatus: 'active',
      });
      setName('');
      setTouched(false);
      await onCreated();
      setMessage({
        kind: 'notice',
        text: `Mandant „${res.tenant.name}“ wurde angelegt (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Mandant konnte nicht erstellt werden.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-label="Mandant anlegen">
      <div className="panel-header">
        <div>
          <h2>Mandant anlegen</h2>
          <p className="panel-desc">
            Neuer Mandant für Geräte aus der Kunden-Zone. Wartende Geräte lassen sich ihm danach direkt zuordnen.
          </p>
        </div>
      </div>
      <form className="inline-form" onSubmit={(e) => void submit(e)}>
        <label htmlFor="tenant-name">
          Name des Mandanten
          <input
            id="tenant-name"
            type="text"
            maxLength={200}
            placeholder="z. B. Musterbau GmbH"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setTouched(true);
            }}
          />
        </label>
        <button type="submit" className="btn-primary" disabled={busy || name.trim() === ''}>
          + Mandant anlegen
        </button>
      </form>
      {touched && name.trim() === '' ? <p className="cell-sub">Noch kein Name eingegeben.</p> : null}
      {messageLine(message)}
    </section>
  );
}
