'use client';

// Eine Zeile des Firmen- & Gruppen-Ordnerbaums links neben der Tabelle.
export type GroupTreeItem = {
  id: string;
  name: string;
  parentId: string | null;
  deviceCount: number;
  children: GroupTreeItem[];
  tenantKind: string | null;
};

// Baut einen flachen Baum mit Zählern aus den Gruppen der API plus den beiden Root-Einträgen.
export function buildGroupTree(
  groups: Array<{ id: string; name: string; parentId: string | null; deviceCount: number; tenantKind: string | null }>,
  tenants: Array<{ id: string; kind: string; name: string; deviceCount: number }>,
): GroupTreeItem[] {
  const byId = new Map<string, GroupTreeItem>();
  const roots: GroupTreeItem[] = [];

  // Root-Einträge: Alle Firmen (intern) und Eigene Geräte.
  roots.push({
    id: '__all__',
    name: 'Alle Firmen',
    parentId: null,
    deviceCount: tenants.reduce((sum, t) => sum + t.deviceCount, 0),
    children: [],
    tenantKind: null,
  });
  const internal = tenants.find((t) => t.kind === 'internal');
  if (internal) {
    roots.push({
      id: '__internal__',
      name: 'Eigene Geräte',
      parentId: null,
      deviceCount: internal.deviceCount,
      children: [],
      tenantKind: 'internal',
    });
  }

  for (const g of groups) {
    byId.set(g.id, { ...g, children: [] });
  }
  for (const g of groups) {
    const node = byId.get(g.id)!;
    if (g.parentId && byId.has(g.parentId)) {
      byId.get(g.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  roots.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  for (const node of byId.values()) {
    node.children.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }
  return roots;
}

interface FolderTreeItemProps {
  node: GroupTreeItem;
  selectedId: string;
  onSelect: (id: string) => void;
}

export function FolderTreeItem({ node, selectedId, onSelect }: FolderTreeItemProps) {
  const selected = selectedId === node.id;
  const label = `${node.name} (${node.deviceCount})`;
  return (
    <li>
      <button
        type="button"
        className={`folder-item ${selected ? 'folder-item-active' : ''}`}
        onClick={() => onSelect(node.id)}
        aria-pressed={selected}
      >
        {label}
      </button>
      {node.children.length > 0 ? (
        <ul className="folder-tree">
          {node.children.map((child) => (
            <FolderTreeItem key={child.id} node={child} selectedId={selectedId} onSelect={onSelect} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
