import { describe, expect, it } from 'vitest';
import { DEVICE_PATHS, isDevicePath } from './devicePaths';

describe('isDevicePath', () => {
  it('isDevicePath_namesEveryPathOfTheDeviceInterface', () => {
    for (const path of DEVICE_PATHS) {
      expect(isDevicePath(path)).toBe(true);
    }
  });

  it('isDevicePath_answersThePathsBelowTheDevicePaths', () => {
    expect(isDevicePath('/api/heartbeat/extra')).toBe(true);
  });

  it('isDevicePath_refusesThePathsOfTheConsole', () => {
    // The console pages and their routes are no device paths. A zone host name that serves
    // them would be a second name for the console without the check of the origin.
    for (const path of ['/', '/geraete', '/anmeldung/verify', '/abmelden', '/api/anderes']) {
      expect(isDevicePath(path)).toBe(false);
    }
  });

  it('isDevicePath_refusesAPathThatOnlyStartsLikeADevicePath', () => {
    expect(isDevicePath('/api/heartbeat-angefragt')).toBe(false);
  });
});
