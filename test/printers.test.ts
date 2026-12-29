import { expect, it } from 'vitest';
import { PresetLibrary, StudioSession, projectConfig, translation } from '../src/core';
import { box, library, runEngine } from './support';

const spec = { name: 'Bench', width: 160, depth: 140, height: 155, firmware: 'klipper', heatedBed: false, nozzle: 0.6, filament: 1.75 } as const;

it('checks custom machine settings and isolates them to a library', () => {
  const local = new PresetLibrary(library.data);
  for (const changes of [{ name: ' ' }, { width: -1 }, { height: Infinity }, { nozzle: 0 }, { nozzle: 1.2 }, { depth: NaN }]) {
    expect(() => local.addCustomPrinter({ ...spec, ...changes })).toThrow();
  }
  const printer = local.addCustomPrinter({ ...spec, startGcode: 'PRINT_START', endGcode: 'PRINT_END' });
  expect(() => local.addCustomPrinter(spec)).toThrow(/already exists/);
  expect(() => library.printer(printer.name)).toThrow(/Unknown/);
  const session = new StudioSession({ library: local, engine: runEngine });
  session.addMesh('part', box(10, 10, 5));
  session.setPrinter(printer.name);
  expect(session.project.objects[0]!.instances[0]!.matrix.slice(12, 14)).toEqual([80, 70]);
  expect(projectConfig(local, session.project)).toMatchObject({
    nozzle_diameter: ['0.6'], machine_start_gcode: 'PRINT_START', machine_end_gcode: 'PRINT_END',
    gcode_flavor: 'klipper',
  });
  session.edit('Add colour', p => ({ ...p, filaments: [...p.filaments, p.filaments[0]!] }));
  expect(session.problems().join()).toContain('single filament');
  session.undo();
  session.undo();
  expect(session.project.printer).toContain('Bambu Lab');
});

it.each(['Custom Bench 0.6 nozzle', 'Prusa MK3S 0.4 nozzle', 'Snapmaker A350 0.4 nozzle', 'Ultimaker 2+ 0.4 nozzle', 'MakerBot Sketch 0.4 nozzle'])('slices a cube for %s', async printer => {
  const local = new PresetLibrary(library.data);
  local.addCustomPrinter(spec);
  const session = new StudioSession({ library: local, engine: runEngine, printer });
  session.addMesh('part', box(8, 8, 3));
  await session.slice(0);
  expect(session.toolpath(0).layers.length).toBeGreaterThan(1);
  expect(() => session.preparePrint(0)).toThrow(/Bambu Lab/);
  if (printer.startsWith('MakerBot')) {
    expect(() => session.exportGcode(0)).toThrow(/does not support/);
    return;
  }
  const code = new TextDecoder().decode(session.exportGcode(0));
  expect(code).toMatch(/^G1 .*E[.0-9]/m);
  expect(code).not.toMatch(/^M(620|621|1002)\b/m);
  if (printer.startsWith('Custom')) {
    expect(code).not.toMatch(/^M(140|190)\b/m);
    expect(code).toContain('gcode_flavor = klipper');
  }
  if (printer.startsWith('Ultimaker')) expect(code).toContain('filament_diameter = 2.85');
  expect(() => session.exportGcode(1)).toThrow(/Slice/);
  session.addMesh('extra', box(3, 3, 3));
  expect(() => session.exportGcode(0)).toThrow(/Slice/);
}, 60000);

it('slices one plate while a model hangs off another, and names it when that plate is asked for', async () => {
  const session = new StudioSession({ library, engine: runEngine, printer: 'Prusa MK3S 0.4 nozzle' });
  session.addMesh('good', box(8, 8, 3));
  session.edit('Add plate', (p) => ({ ...p, plates: [...p.plates, { ...p.plates[0]!, id: session.newId() }] }));
  const off = session.addMesh('off', box(8, 8, 3), 1);
  session.editObject('Move', off, (o) => ({ ...o, instances: o.instances.map((i) => ({ ...i, matrix: translation(0, 50, 0) })) }));
  await session.slice(0);
  expect(session.toolpath(0).layers.length).toBeGreaterThan(1);
  await expect(session.slice(1)).rejects.toThrow('off is outside the build plate.');
  await expect(session.slice()).rejects.toThrow('off is outside the build plate.');
}, 60000);
