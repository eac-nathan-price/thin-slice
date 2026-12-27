import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { bambuConnectUrl } from '../src/client';
import { StudioSession } from '../src/core';
import { box, library, object, part, project, runEngine } from './support';
import { version } from '../package.json';
import models from '../src/core/model-ids.json';

it('identifies the printer and producer without changing any print commands', async () => {
  const session = new StudioSession({ library, engine: runEngine });
  session.load(project([object([part('normal_part', box(10, 10, 10))], 1)], { plates: [1, 2].map(id => ({ id, name: '', locked: false, settings: {} })) }));
  expect(() => session.preparePrint(1)).toThrow(/Slice/);
  const slice = await session.slice(1);
  expect(() => session.preparePrint(0)).toThrow(/plate/);
  const files = unzipSync(session.preparePrint(1)), original = unzipSync(slice.file);
  const name = 'Metadata/plate_2.gcode', code = files[name]!;
  expect(strFromU8(code)).toContain('; Thin Slice ' + version);
  expect(strFromU8(code).split('\n').slice(2)).toEqual(strFromU8(original[name]!).split('\n').slice(2));
  expect(strFromU8(files[name + '.md5']!)).toBe(createHash('md5').update(code).digest('hex').toUpperCase());
  const info = strFromU8(files['Metadata/slice_info.config']!);
  expect(info).toContain('key="printer_model_id" value="BL-P001"');
  expect(info).toContain('key="X-BBL-Client-Name" value="Thin Slice"');
  expect(info).toContain(`key="X-BBL-Client-Version" value="${version}"`);
  expect(info).not.toContain('%.2f');
  expect(strFromU8(files['3D/3dmodel.model']!)).toContain(`name="Application">Thin Slice ${version}<`);
  expect(session.toolpath(1).layers.length).toBeGreaterThan(0);
  session.edit('rename', p => ({ ...p, name: 'changed' }));
  expect(() => session.preparePrint(1)).toThrow(/current/);
}, 60_000);

it('has the model IDs of all bundled Bambu printers', () => {
  expect(new Set(Object.keys(models))).toEqual(new Set(library.printers.filter(p => !p.output).map(p => p.model)));
});

it('passes only absolute local print paths to Connect and encodes each argument once', () => {
  const url = new URL(bambuConnectUrl('C:\\Users\\A & B\\#1 %.gcode.3mf'));
  expect(url.protocol).toBe('bambu-connect:');
  expect(url.host).toBe('import-file');
  expect(Object.fromEntries(url.searchParams)).toEqual({ path: 'C:/Users/A & B/#1 %.gcode.3mf', name: '#1 %', version: '1.0.0' });
  expect(bambuConnectUrl('/Users/me/plate.gcode.3mf')).toContain('path=%2FUsers%2Fme%2Fplate.gcode.3mf');
  for (const path of ['relative.gcode.3mf', '/plain.3mf', '//host/file.gcode.3mf', '/a/../b.gcode.3mf', 'https://host/f.gcode.3mf']) expect(() => bambuConnectUrl(path)).toThrow();
});
