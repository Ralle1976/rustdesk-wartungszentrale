import { createServer, type Server } from 'node:http';
import { WebSocketServer } from 'ws';

// The gateway of the test: it takes the frames of the desk and keeps them, and it hands them over on a plain
// request so a test can look at them. In the operation this is the RustDesk client behind the address in the
// configuration; here it is the evidence that the frames really went out.
export type Gateway = {
  url: string;
  frames: () => string[];
  stop: () => Promise<void>;
};

export async function startGateway(port: number): Promise<Gateway> {
  const frames: string[] = [];
  const http: Server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ frames }));
  });
  const sockets = new WebSocketServer({ server: http });
  sockets.on('connection', (socket) => {
    socket.on('message', (data) => { frames.push(data.toString()); });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, '127.0.0.1', () => resolve());
  });
  return {
    url: `ws://127.0.0.1:${port}`,
    frames: () => frames,
    stop: async () => {
      sockets.close();
      await new Promise<void>((resolve) => { http.close(() => resolve()); });
    },
  };
}
