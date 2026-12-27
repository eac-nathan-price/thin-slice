// Optional, single-user loopback service for the local studio. The Bambu token
// stays in this process, scoped to one dialog and expires after ten minutes.
import { randomUUID } from 'node:crypto';
import type { Connect } from 'vite';
import { BambuCloud, CloudError } from './bambu';

export function cloudMiddleware(cloud = new BambuCloud()): Connect.NextHandleFunction {
  let session: { id: string; token: string; printing: boolean } | undefined;
  let cooldown = 0;
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const reply = (body: object, status = 200) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    const host = req.headers.host, origin = req.headers.origin;
    if (req.method !== 'POST' || req.socket.remoteAddress !== '127.0.0.1' || !host || host !== '127.0.0.1:' + req.socket.localPort ||
        origin !== 'http://' + host || req.headers['x-thin-slice'] !== '1') return reply({ error: 'Use Thin Slice on this computer.' }, 403);
    try {
      const print = req.url === '/print';
      const size = Number(req.headers['content-length']);
      if (!Number.isInteger(size) || size < 1 || size > (print ? 100e6 : 2048)) return reply({ error: 'Invalid request size. Print files are limited to 100 MB.' }, 413);
      const parts: Buffer[] = [];
      for await (const chunk of req) parts.push(chunk);
      const data = Buffer.concat(parts);
      if (req.url === '/code' || req.url === '/login') {
        const { email, code } = JSON.parse(data.toString());
        if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new CloudError('Enter your account email.');
        if (req.url === '/code') {
          if (Date.now() < cooldown) throw new CloudError('Wait a minute before requesting another code.');
          cooldown = Date.now() + 60_000;
          await cloud.sendCode(email);
          return reply({});
        }
        if (typeof code !== 'string' || !/^\d{4,10}$/.test(code)) throw new CloudError('Enter the emailed code.');
        const token = await cloud.login(email, code);
        const printers = await cloud.printers(token);
        const id = randomUUID();
        session = { id, token, printing: false };
        setTimeout(() => { if (session?.id === id) session = undefined; }, 600_000).unref();
        return reply({ id, printers });
      }
      const current = session;
      if (!current || req.headers['x-session'] !== current.id) return reply({ error: 'Reopen Print to sign in again.' }, 401);
      if (req.url === '/logout') { session = undefined; return reply({}); }
      if (!print || current.printing || req.headers['x-confirm'] !== 'print') throw new CloudError('Print was not confirmed or already submitted.');
      current.printing = true;
      try {
        const task = await cloud.print(current.token, String(req.headers['x-printer']), data, Number(req.headers['x-slot']),
          () => session === current && !res.destroyed);
        reply({ task });
      } finally {
        // A lost response must never cause an automatic second print.
        if (session === current) session = undefined;
      }
    } catch (error) {
      reply({ error: error instanceof CloudError ? error.message : 'Could not complete the Bambu Cloud request.' }, 502);
    }
  };
}
