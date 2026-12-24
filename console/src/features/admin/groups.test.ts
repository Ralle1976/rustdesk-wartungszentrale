import { describe, expect, it } from 'vitest';
import { buildGroupTree } from './groups';

// Die reinen Teile von groups.ts: der Baum aus der flachen Liste, sortiert, Wurzeln zuerst.

describe('buildGroupTree', () => {
  const groups = [
    { id: 'g1', tenantId: 't1', parentId: null, name: 'Z-Gruppe', sortOrder: 0, createdAt: '2026-01-01T00:00:00.000Z', deviceCount: 2 },
    { id: 'g2', tenantId: 't1', parentId: 'g1', name: 'Untergruppe', sortOrder: 0, createdAt: '2026-01-01T00:00:00.000Z', deviceCount: 1 },
    { id: 'g3', tenantId: 't1', parentId: null, name: 'A-Gruppe', sortOrder: 0, createdAt: '2026-01-01T00:00:00.000Z', deviceCount: 0 },
  ];

  it('puts root groups first and sorts them by name', () => {
    const roots = buildGroupTree(groups as never[]);
    expect(roots.map((r) => r.name)).toEqual(['A-Gruppe', 'Z-Gruppe']);
  });

  it('nests children under their parent', () => {
    const roots = buildGroupTree(groups as never[]);
    const z = roots.find((r) => r.name === 'Z-Gruppe');
    expect(z?.children.map((c) => c.name)).toEqual(['Untergruppe']);
  });

  // Eine Gruppe ohne Eltern-Gruppe in der Liste wird selbst zur Wurzel.
  it('treats a group with a missing parent as a root', () => {
    const roots = buildGroupTree([
      { id: 'g9', tenantId: 't1', parentId: 'nicht-da', name: 'Verwaiste', sortOrder: 0, createdAt: '2026-01-01T00:00:00.000Z', deviceCount: 0 },
    ] as never[]);
    expect(roots.map((r) => r.name)).toEqual(['Verwaiste']);
  });
});
