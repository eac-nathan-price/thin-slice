// Server side only. These are community-documented endpoints, not a public SDK.
// A task ID means the cloud recorded the request. Firmware can still refuse it.
import { createHash } from 'node:crypto';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { version } from '../../package.json';
import { unavailable, type CloudPrinter } from './protocol';

const identity = {
  'User-Agent': `ThinSlice/${version} (Thin Slice)`,
  'X-BBL-Client-Name': 'Thin Slice',
  'X-BBL-Client-Type': 'slicer',
  'X-BBL-Client-Version': version,
};
const user = '/v1/iot-service/api/user';
const beds = new Map([
  ['Textured PEI Plate', 'textured_plate'], ['High Temp Plate', 'hot_plate'],
  ['Cool Plate', 'cool_plate'], ['Engineering Plate', 'eng_plate'], ['Supertack Plate', 'supertack_plate'],
]);

export class CloudError extends Error {}
function check(condition: unknown, message = 'Unexpected Bambu Cloud response.'): asserts condition {
  if (!condition) throw new CloudError(message);
}
function id(value: unknown): string {
  check((typeof value === 'string' || Number.isSafeInteger(value)) && /^[A-Za-z0-9_-]+$/.test(String(value)));
  return String(value);
}

/** Read the printer from the prepared file, never from a separately supplied browser setting. */
function inspect(file: Uint8Array) {
  let size = 0;
  const files = unzipSync(file, { filter(entry) {
    size += entry.originalSize;
    check(size <= 500e6, 'Print exceeds the 500 MB unpacked limit.');
    return true;
  } });
  const text = (key: string) => strFromU8(files[key] ?? new Uint8Array());
  const info = text('Metadata/slice_info.config');
  const plate = Number(/key="index" value="(\d+)"/.exec(info)?.[1]);
  const model = /key="printer_model_id" value="([\w-]+)"/.exec(info)?.[1];
  const nozzle = Number(/key="nozzle_diameters" value="([\d.]+)"/.exec(info)?.[1]);
  const code = `Metadata/plate_${plate}.gcode`;
  const gcode = files[code];
  check(model && nozzle > 0 && plate > 0 && gcode && Object.keys(files).filter(k => k.endsWith('.gcode')).length === 1,
    'Slice a single plate with a single nozzle for cloud printing.');
  check(info.includes('key="X-BBL-Client-Name" value="Thin Slice"') &&
    info.includes(`key="X-BBL-Client-Version" value="${version}"`) &&
    text('3D/3dmodel.model').includes(`name="Application">Thin Slice ${version}</metadata>`) &&
    strFromU8(gcode.subarray(0, 128)).includes(`; Thin Slice ${version}`) &&
    text(code + '.md5') === checksum(gcode), 'The Thin Slice print file is invalid. Slice again.');
  check(info.match(/<filament /g)?.length === 1 && info.includes('<filament id="1"'), 'Use a single filament in position 1.');
  const settings = JSON.parse(text('Metadata/project_settings.config'));
  const bedType = beds.get(settings.curr_bed_type);
  check(bedType, 'Unknown build plate type.');
  delete files[code];
  delete files[code + '.md5'];
  return { plate, model, nozzle, bedType, config: zipSync(files, { level: 4 }) };
}
const checksum = (file: Uint8Array) => createHash('md5').update(file).digest('hex').toUpperCase();

export class BambuCloud {
  constructor(private readonly request: typeof fetch = fetch) {}

  private async api(path: string, token?: string, body?: object, method = body ? 'POST' : 'GET') {
    const response = await this.request('https://api.bambulab.com' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { ...identity, ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    check(response.ok, response.status === 403 ? 'Bambu Cloud denied Thin Slice access (403).' :
      response.status === 401 ? 'Bambu Cloud sign-in expired.' : `Bambu Cloud returned HTTP ${response.status}.`);
    const text = await response.text();
    const data = text.trim() ? JSON.parse(text) : {};
    check(data && !data.error && (data.code == null || Number(data.code) === 0), 'Bambu Cloud declined the request.');
    return data;
  }

  async sendCode(email: string) {
    await this.api('/v1/user-service/user/sendemail/code', undefined, { email, type: 'codeLogin' });
  }
  async login(email: string, code: string): Promise<string> {
    const { accessToken } = await this.api('/v1/user-service/user/login', undefined, { account: email, code });
    check(typeof accessToken === 'string' && accessToken, 'Bambu could not complete email sign-in.');
    return accessToken;
  }

  async printers(token: string): Promise<CloudPrinter[]> {
    const { devices } = await this.api(user + '/bind', token);
    check(Array.isArray(devices));
    // Never forward LAN access codes or the raw cloud response.
    return devices.map(d => ({
      id: id(d.dev_id), name: String(d.name || d.dev_product_name || d.dev_id), model: String(d.dev_model_name),
      nozzle: Number(d.nozzle_diameter), online: d.online === true, status: String(d.print_status || ''),
    }));
  }

  private async upload(url: string, file: Uint8Array) {
    const target = new URL(url);
    check(target.protocol === 'https:' && !target.username && !target.password && !target.port &&
      /(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/.test(target.hostname) && target.search,
      'Unrecognized cloud storage destination.');
    // Presigned PUTs have no API credentials or Content-Type. No redirects.
    const reply = await this.request(target, { method: 'PUT', headers: identity, body: file as BodyInit,
      redirect: 'error', signal: AbortSignal.timeout(120_000) });
    check(reply.ok, `Cloud upload failed (HTTP ${reply.status}).`);
  }

  async print(token: string, deviceId: string, file: Uint8Array, slot: number, active: () => boolean) {
    check(Number.isInteger(slot) && slot >= -1 && slot <= 3, 'Choose an external spool or an AMS slot.');
    const { plate, model, nozzle, bedType, config } = inspect(file);
    const ready = async () => {
      const printer = (await this.printers(token)).find(p => p.id === deviceId);
      check(printer && !unavailable(printer, model, nozzle), 'Check printer availability, model and nozzle.');
      check(active(), 'Print cancelled before dispatch.');
    };
    await ready();
    const title = `Thin Slice - Plate ${plate}`;
    const project = await this.api(user + '/project', token, { name: title });
    const pid = id(project.project_id), modelId = id(project.model_id), profile = id(project.profile_id);
    const ticket = project.upload_ticket;
    check(typeof ticket === 'string' && ticket && Number.isSafeInteger(Number(profile)) && Number(profile) > 0);
    check(active(), 'Print cancelled before upload.');
    await this.upload(project.upload_url, config);
    await this.api(user + '/notification', token, { action: 'upload', upload: { origin_file_name: 'thin-slice.3mf', ticket } }, 'PUT');
    for (let i = 0; ; i++) {
      const result = await this.api(user + '/notification?action=upload&ticket=' + encodeURIComponent(ticket), token);
      if (result.message === 'success') break;
      check(active() && result.message === 'running' && i < 14, 'Bambu Cloud did not finish processing this file.');
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const { urls } = await this.api(`${user}/upload?models=${modelId}_${profile}_${plate}.3mf`, token);
    const url = urls?.[0]?.url;
    check(typeof url === 'string');
    check(active(), 'Print cancelled before upload.');
    await this.upload(url, file);
    await this.api(user + '/project/' + pid, token, {
      profile_id: profile, profile_print_3mf: [{ plate_idx: plate, url, md5: checksum(file) }],
    }, 'PATCH');

    // Re-check after a potentially long upload. Never retry a dispatch or fall back to MQTT.
    await ready();
    const task = await this.api('/v1/user-service/my/task', token, {
      mode: 'cloud_file', title, deviceId, modelId, profileId: Number(profile), plateIndex: plate, cover: '',
      bedType, bedLeveling: true, autoBedLeveling: 1, flowCali: false, layerInspect: false, timelapse: false,
      useAms: slot >= 0, amsDetailMapping: [], nozzleInfos: [], filamentSettingIds: [],
      ...(slot >= 0 && { amsMapping: [slot], amsMapping2: [{ amsId: 0, slotId: slot }] }),
    });
    check(task.id && task.id !== '0', 'No cloud task ID was returned.');
    return id(task.id);
  }
}
