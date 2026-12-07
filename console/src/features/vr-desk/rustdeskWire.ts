// The wire of the browser: a WebSocket to the gateway. The gateway speaks the protocol of the client; this side
// only writes the frames. The wire is the exchangeable part of the transport — a stub in the test, a socket in the
// operation.
export interface RustDeskWire {
  send(data: string): void;
  close(): void;
  onOpen(listener: () => void): void;
  onClose(listener: (reason: string) => void): void;
  onError(listener: (message: string) => void): void;
}

// The keystrokes of a technician are worth something to an attacker, so the line to them may not run unencrypted.
// A plain socket is only allowed to the machine in front of the technician.
export function assertSafeGateway(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Das Gateway "${url}" ist keine gültige Adresse`);
  }
  if (parsed.protocol === 'wss:') return;
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  if (parsed.protocol === 'ws:' && local) return;
  throw new Error('Das Gateway muss wss:// nutzen; ws:// ist nur lokal erlaubt');
}

// A new wire per attempt: a socket that failed does not come back.
export function createWebSocketWire(url: string): () => RustDeskWire {
  assertSafeGateway(url);
  return () => {
    const socket = new WebSocket(url);
    const open = new Set<() => void>();
    const close = new Set<(reason: string) => void>();
    const error = new Set<(message: string) => void>();
    socket.addEventListener('open', () => { for (const listener of open) listener(); });
    socket.addEventListener('close', (event) => {
      const reason = event.reason === '' ? 'Die Verbindung wurde geschlossen' : event.reason;
      for (const listener of close) listener(reason);
    });
    socket.addEventListener('error', () => { for (const listener of error) listener('Der WebSocket meldet einen Fehler'); });
    return {
      send: (data: string) => socket.send(data),
      close: () => socket.close(),
      onOpen: (listener) => { open.add(listener); },
      onClose: (listener) => { close.add(listener); },
      onError: (listener) => { error.add(listener); },
    };
  };
}
