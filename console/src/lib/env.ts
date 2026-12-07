export type Env = { appDatabaseUrl: string };

// The address as a URL, or null when the text is not an address.
const urlOf = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

// Every pool of the application is made from an address that passed here, the one of the process
// (readEnv) and any other (createPool): the application never signs in as the owner of the tables.
// A parameter `user` in the address names the role that signs in, whatever stands before the @:
// such an address is refused as well.
export function requireAppAddress(address: string): void {
  const url = urlOf(address);
  if (!url || url.username !== 'wartung_app' || url.searchParams.has('user')) {
    throw new Error('APP_DATABASE_URL must sign in as wartung_app');
  }
}

// Read once when the process starts. A missing or wrong variable stops the process before it
// serves anything. Messages name the variable, never its value.
// Partial: the tests name only the variables they set, and the Next.js types make NODE_ENV required.
export function readEnv(source: Partial<NodeJS.ProcessEnv> = process.env): Env {
  const appDatabaseUrl = source.APP_DATABASE_URL;
  if (!appDatabaseUrl) throw new Error('Missing environment variable APP_DATABASE_URL');
  requireAppAddress(appDatabaseUrl);
  return { appDatabaseUrl };
}
