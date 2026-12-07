// The way into the headset, asked of the browser. The answer is the session or the sentence that says why there is
// none: the page shows that sentence and stays a picture on the screen. A browser that refuses the question throws,
// and a click that ends in nothing would leave a person without a word.

export type HeadsetAnswer = { session: XRSession } | { message: string };

const ON_THE_SCREEN = ' Der 3D-Raum läuft auf dem Bildschirm weiter.';

const REFUSALS: Record<string, string> = {
  NotAllowedError: 'die Freigabe wurde verweigert',
  NotFoundError: 'kein Headset gefunden',
  SecurityError: 'die Seite darf WebXR nicht nutzen',
  NotSupportedError: 'immersive VR wird nicht unterstützt',
};

const said = (sentence: string): HeadsetAnswer => ({ message: `${sentence}.${ON_THE_SCREEN}` });

export async function requestHeadset(): Promise<HeadsetAnswer> {
  if (navigator.xr === undefined) return said('Kein WebXR in diesem Browser');
  try {
    if (!(await navigator.xr.isSessionSupported('immersive-vr'))) return said('Kein VR-Headset verbunden');
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    return { session };
  } catch (error) {
    // The browser names a refusal by the name of its error; anything else is said with the words it came with.
    let reason = 'unbekannter Fehler';
    if (error instanceof Error) reason = REFUSALS[error.name] ?? (error.message || error.name);
    return said(`Headset-Zugriff fehlgeschlagen: ${reason}`);
  }
}
