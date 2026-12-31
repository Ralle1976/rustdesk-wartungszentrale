'use client';
import { useCallback, useEffect, useState } from 'react';

export type DeviceGroup = { id: string; name: string; parentId: string | null; tenantId: string };

// Die Gruppen der Konsole, gelesen von der Seite des Administrators.
const readGroups = async (): Promise<DeviceGroup[]> => {
  const res = await fetch('/api/admin/groups', { cache: 'no-store' });
  if (!res.ok) throw new Error('the groups are not readable');
  const body = (await res.json()) as { flat: DeviceGroup[] };
  return body.flat;
};

// The groups of the folder tree and of the group select of a row. The page brings them with the devices, so the
// tree stands filled from the first paint; the browser reads them again afterwards, because a group may be created
// in another window.
export function useGroups(initial: DeviceGroup[]): {
  groups: DeviceGroup[];
  reloadGroups: () => Promise<void>;
} {
  const [groups, setGroups] = useState<DeviceGroup[]>(initial);

  const reloadGroups = useCallback(async (): Promise<void> => {
    const fresh = await readGroups().catch(() => null);
    if (fresh) setGroups(fresh);
  }, []);

  useEffect(() => {
    let aborted = false;
    void readGroups()
      .then((fresh) => {
        if (!aborted) setGroups(fresh);
      })
      .catch(() => undefined);
    return () => {
      aborted = true;
    };
  }, []);

  return { groups, reloadGroups };
}
