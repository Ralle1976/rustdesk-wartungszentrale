// What a pool of the application may do: ten connections that give up connecting after ten seconds, and sessions
// whose statement or open transaction lasts longer than thirty seconds are ended by the server. The pool of the
// chain (db.ts) and the pool of the models (prisma.ts) each get these limits; they stay two pools.
export const POOL_LIMITS = {
  application_name: 'wartungszentrale',
  connectionTimeoutMillis: 10_000,
  idle_in_transaction_session_timeout: 30_000,
  statement_timeout: 30_000,
  max: 10,
};
