export const dynamic = 'force-dynamic';

// Public ping for container health checks: no secrets, no DB, no auth — only that the server answers.
// The detailed /api/health (with ledger and anchor status) stays behind requireSignedIn.
export function GET(): Response {
  return Response.json({ ok: true, checkedAt: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
