// Next.js calls register once when the server starts, and not during the build. This file is compiled for the Edge
// Runtime as well, which reports every Node.js module and API named in it, so the check lies in a file for the
// Node.js runtime and is loaded inside that branch only: the form the documentation of Next.js names for code of one
// runtime. The route modules themselves read nothing at load time.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { checkStartup } = await import('./instrumentation.node');
  checkStartup();
}
