import { afterEach, expect, it, vi } from 'vitest';
import { cameraStep } from './cameraMotion';

afterEach(() => vi.unstubAllGlobals());

it('jumps to the new view for readers who asked for reduced motion and glides otherwise', () => {
  vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }) });
  expect(cameraStep()).toBe(1);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  expect(cameraStep()).toBe(0.16);
});
