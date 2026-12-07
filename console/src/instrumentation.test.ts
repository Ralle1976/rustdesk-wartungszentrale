import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { register } from './instrumentation';
import { checkStartup } from './instrumentation.node';

// The variables of a valid start. The address connects nowhere: register reads it and opens nothing.
const valid = {
  NEXT_RUNTIME: 'nodejs',
  APP_DATABASE_URL: 'postgresql://wartung_app@127.0.0.1:54329/wartung',
  DEVICE_ZONES: 'wartung.example.cloud=kunden',
  ADDRESS_TAG_KEY: 'schluessel-der-anfrageschicht-mit-32-zeichen',
  ANCHOR_FILE: join(tmpdir(), 'wartungszentrale-instrumentation-ankers.jsonl'),
  CONSOLE_ORIGIN: 'https://wartung.example.cloud',
};

// The spy throws where the application ends, so that the test goes on and can look at what was asked of the process.
const exitThrows = () => vi.spyOn(process, 'exit').mockImplementation(() => {
  throw new Error('process.exit');
});

beforeEach(() => {
  // Set here and restored after every test.
  for (const [name, value] of Object.entries(valid)) vi.stubEnv(name, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('register', () => {
  it('register_resolvesWhenTheVariablesAreValid', async () => {
    const exit = exitThrows();
    await expect(register()).resolves.toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });

  it('register_doesNothingOnEdgeRuntime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    delete process.env.DEVICE_ZONES;
    const exit = exitThrows();
    await expect(register()).resolves.toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });

  it('register_endsTheStartWhenAVariableIsMissing', async () => {
    delete process.env.DEVICE_ZONES;
    const exit = exitThrows();
    const lines: string[] = [];
    expect(() =>
      checkStartup(
        (code) => {
          process.exit(code);
        },
        (line) => lines.push(line),
      ),
    ).toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines).toEqual(['startup failed: Missing environment variable DEVICE_ZONES']);

    await expect(register()).rejects.toThrow('process.exit');
    expect(exit).toHaveBeenCalledTimes(2);
  });
});
