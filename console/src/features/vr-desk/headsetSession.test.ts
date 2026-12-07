import { afterEach, expect, it, vi } from 'vitest';
import { requestHeadset } from './headsetSession';

afterEach(() => vi.unstubAllGlobals());

const ON_THE_SCREEN = ' Der 3D-Raum läuft auf dem Bildschirm weiter.';

it('says why there is no session when the browser has no WebXR or no headset is there', async () => {
  vi.stubGlobal('navigator', {});
  expect(await requestHeadset()).toEqual({ message: `Kein WebXR in diesem Browser.${ON_THE_SCREEN}` });
  vi.stubGlobal('navigator', { xr: { isSessionSupported: () => Promise.resolve(false) } });
  expect(await requestHeadset()).toEqual({ message: `Kein VR-Headset verbunden.${ON_THE_SCREEN}` });
});

it('hands over the session the browser grants, asked for in the words of the room', async () => {
  const session = { end: () => undefined };
  const requestSession = vi.fn(() => Promise.resolve(session));
  vi.stubGlobal('navigator', { xr: { isSessionSupported: () => Promise.resolve(true), requestSession } });
  expect(await requestHeadset()).toEqual({ session });
  expect(requestSession).toHaveBeenCalledWith('immersive-vr', { optionalFeatures: ['local-floor'] });
});

// A refusal of the browser throws: the click ends in a sentence and not in nothing.
it('answers a refusal with its reason, a thrown non-error as an unknown one', async () => {
  vi.stubGlobal('navigator', { xr: { isSessionSupported: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) } });
  expect(await requestHeadset()).toEqual({ message: `Headset-Zugriff fehlgeschlagen: die Freigabe wurde verweigert.${ON_THE_SCREEN}` });
  vi.stubGlobal('navigator', { xr: { isSessionSupported: () => Promise.resolve(true), requestSession: () => Promise.reject(new Error('Session creation failed')) } });
  expect(await requestHeadset()).toEqual({ message: `Headset-Zugriff fehlgeschlagen: Session creation failed.${ON_THE_SCREEN}` });
  vi.stubGlobal('navigator', { xr: { isSessionSupported: () => Promise.reject('no reason') } });
  expect(await requestHeadset()).toEqual({ message: `Headset-Zugriff fehlgeschlagen: unbekannter Fehler.${ON_THE_SCREEN}` });
});
