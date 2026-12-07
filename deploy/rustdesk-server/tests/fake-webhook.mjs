// A webhook that answers with a fixed status code and writes the request body
// to a file, so the test can look at what the alert script sends.
// Usage: node fake-webhook.mjs <port> <status> <body file>
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

const [port, status, bodyFile] = process.argv.slice(2);

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    if (bodyFile) writeFileSync(bodyFile, body);
    res.writeHead(Number(status) || 200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
});

server.listen(Number(port), '127.0.0.1', () => {
  process.stdout.write(`listening on ${port}\n`);
});
