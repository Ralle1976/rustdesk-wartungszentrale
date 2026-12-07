import { describe, expect, it } from 'vitest';
import { isReadOnlyRole, mayChange, mayExportAudit, roleLabel } from '../auth/keyrule';

describe('audit RBAC matrix', () => {
  it('enforces auditor as strictly read-only while allowing audit exports', () => {
    expect(mayChange('owner')).toBe(true);
    expect(mayChange('admin')).toBe(true);
    expect(mayChange('technician')).toBe(false);
    expect(mayChange('auditor')).toBe(false);
    expect(mayChange('observer')).toBe(false);

    expect(isReadOnlyRole('auditor')).toBe(true);
    expect(isReadOnlyRole('observer')).toBe(true);
    expect(isReadOnlyRole('admin')).toBe(false);

    expect(mayExportAudit('owner')).toBe(true);
    expect(mayExportAudit('admin')).toBe(true);
    expect(mayExportAudit('auditor')).toBe(true);
    expect(mayExportAudit('technician')).toBe(false);
    expect(mayExportAudit('observer')).toBe(false);

    expect(roleLabel('auditor')).toBe('Auditor');
  });
});
