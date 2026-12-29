import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, expect, it } from 'vitest';
import { version } from '../package.json';
import { BambuCloud } from '../src/cloud/bambu';
import { cloudMiddleware } from '../src/cloud/local';
import { StudioSession } from '../src/core';
import { box, library, object, part, project, runEngine } from './support';

let file: Uint8Array;
beforeAll(async () => {
  const session = new StudioSession({ library, engine: runEngine });
  session.load(project([object([part('normal_part', box(10, 10, 10))])]));
  await session.slice(0);
  file = session.preparePrint(0);
}, 60_000);

function service(options: { deny?: boolean; lost?: boolean; host?: string; busy?: boolean; nozzle?: number } = {}) {
  const calls: Request[] = [];
  const storage = `https://${options.host || 'example.s3.us-west-2.amazonaws.com'}`;
  let checks = 0;
  const cloud = new BambuCloud(async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    const url = new URL(request.url);
    if (url.origin === storage) return new Response('');
    const json = Response.json;
    switch (url.pathname.split('/').pop()) {
      case 'code': return json({});
      case 'login': return json({ accessToken: 'private-token' });
      case 'bind': return json({ devices: [{ name: 'Workshop', dev_id: 'ABC123', online: true, print_status: ++checks === 2 && options.busy ? 'RUNNING' : 'SUCCESS',
        dev_model_name: 'BL-P001', nozzle_diameter: options.nozzle ?? 0.4, dev_access_code: 'private-pin' }] });
      case 'project': return json({ project_id: '12', profile_id: '34', model_id: 'US56', upload_url: storage + '/config?signature=x', upload_ticket: 'ticket+value' });
      case 'notification': return json({ message: 'success' });
      case 'upload': return json({ urls: [{ url: storage + '/print?signature=y' }] });
      case '12': return json({});
      case 'task':
        if (options.lost) throw new Error('connection lost');
        if (options.deny) return json({ error: 'private message' }, { status: 403 });
        return json({ id: 123 });
      default: throw new Error('unexpected request');
    }
  });
  return { cloud, calls, send: () => cloud.print('private-token', 'ABC123', file, 2, () => true) };
}

it('sends the prepared single plate once, identifying Thin Slice on every request', async () => {
  const { calls, send } = service();
  expect(await send()).toBe('123');
  expect(calls.map(r => r.method + ' ' + new URL(r.url).pathname.split('/').pop())).toEqual([
    'GET bind', 'POST project', 'PUT config', 'PUT notification', 'GET notification', 'GET upload', 'PUT print', 'PATCH 12', 'GET bind', 'POST task',
  ]);
  for (const request of calls) {
    expect(request.headers.get('user-agent')).toContain('Thin Slice');
    expect(request.headers.get('x-bbl-client-name')).toBe('Thin Slice');
    expect(request.headers.get('x-bbl-client-version')).toBe(version);
    expect(JSON.stringify([...request.headers]) + request.url).not.toMatch(/bambu\s*studio/i);
    expect(request.redirect).toBe('error');
    if (new URL(request.url).host === 'api.bambulab.com') {
      expect(request.headers.get('authorization')).toBe('Bearer private-token');
      expect(await request.clone().text()).not.toMatch(/bambu\s*studio/i);
    } else {
      expect(request.headers.has('authorization')).toBe(false);
      expect(request.headers.has('content-type')).toBe(false);
    }
  }
  const config = unzipSync(new Uint8Array(await calls[2]!.arrayBuffer()));
  expect(config['Metadata/plate_1.gcode']).toBeUndefined();
  expect(strFromU8(config['Metadata/slice_info.config']!)).toContain('Thin Slice');
  expect(new URL(calls[4]!.url).searchParams.get('ticket')).toBe('ticket+value');
  expect(new URL(calls[5]!.url).searchParams.get('models')).toBe('US56_34_1.3mf');
  expect(Buffer.from(await calls[6]!.arrayBuffer()).equals(file)).toBe(true);
  expect(await calls[7]!.json()).toMatchObject({ profile_print_3mf: [{ plate_idx: 1, md5: createHash('md5').update(file).digest('hex').toUpperCase() }] });
  expect(await calls[9]!.json()).toMatchObject({ profileId: 34, modelId: 'US56', deviceId: 'ABC123', plateIndex: 1, useAms: true, amsMapping: [2], bedType: 'textured_plate' });
});

it('stops on a wrong nozzle, busy printer, or untrusted storage, and never retries a task', async () => {
  for (const options of [{ nozzle: 0.6 }, { busy: true }, { host: 'untrusted.example' }, { deny: true }, { lost: true }]) {
    const { calls, send } = service(options);
    await expect(send()).rejects.toThrow(options.deny ? /403/ : /./);
    expect(calls.some(r => r.url.includes('untrusted'))).toBe(false);
    expect(calls.filter(r => r.url.endsWith('/task'))).toHaveLength(options.deny || options.lost ? 1 : 0);
    if (options.nozzle) expect(calls).toHaveLength(1);
  }
});

it('keeps account credentials and LAN codes off the browser, rejects cross-origin requests and consumes confirmation once', async () => {
  const { cloud, calls } = service();
  const handler = cloudMiddleware(cloud);
  const server = createServer((req, res) => handler(req, res, () => {})).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const origin = 'http://127.0.0.1:' + address.port;
  const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) => fetch(origin + path, {
    method: 'POST', headers: { origin, 'x-thin-slice': '1', ...headers }, body,
  });
  try {
    const login = JSON.stringify({ email: 'test@example.org', code: '123456' });
    expect((await post('/code', login, { origin: 'https://untrusted.example' })).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await post('/code', login)).ok).toBe(true);
    const account = await (await post('/login', login)).json();
    expect(account.printers[0].name).toBe('Workshop');
    expect(JSON.stringify(account)).not.toContain('private-');
    expect(calls.slice(0, 2).every(r => r.headers.get('x-bbl-client-name') === 'Thin Slice' && !r.headers.has('authorization'))).toBe(true);
    const headers = { 'x-session': account.id, 'x-printer': 'ABC123', 'x-slot': '-1', 'x-confirm': 'print' };
    expect((await post('/print', file as BodyInit, { ...headers, 'x-confirm': '' })).ok).toBe(false);
    expect(await (await post('/print', file as BodyInit, headers)).json()).toEqual({ task: '123' });
    expect((await post('/print', file as BodyInit, headers)).status).toBe(401);
    expect(await calls.at(-1)!.json()).toMatchObject({ useAms: false });
  } finally { server.close(); }
});
