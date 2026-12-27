// Run with the same BambuStudio resources directory as build-presets.mjs.
// Third-party vendors reuse internal names such as fdm_machine_common, so
// qualify their base presets before loading them alongside the BBL library.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = join(process.argv[2], 'profiles');
const read = path => JSON.parse(readFileSync(join(base, path), 'utf8'));
const data = { printers: [], machine: {}, process: {}, filament: {} };
for (const vendor of ['Anker', 'Anycubic', 'Creality', 'Elegoo', 'Geeetech', 'Prusa', 'Tronxy', 'Voron', 'Voxelab']) {
  const manifest = read(vendor + '.json');
  const presets = {};
  for (const kind of ['machine', 'process', 'filament']) {
    const list = manifest[kind + '_list'].map(entry => read(join(vendor, entry.sub_path)));
    presets[kind] = new Map(list.map(p => [p.name, p]));
  }
  const resolve = (kind, name) => {
    const p = presets[kind].get(name);
    if (!p) throw new Error(`Missing ${vendor} ${kind} ${name}`);
    return { ...(p.inherits && resolve(kind, p.inherits)), ...p };
  };
  function keep(kind, name) {
    const preset = { ...presets[kind].get(name) };
    const key = preset.instantiation === 'true' ? name : vendor + '/' + name;
    if (data[kind][key]) return key;
    if (preset.inherits) preset.inherits = keep(kind, preset.inherits);
    delete preset.compatible_printers;
    delete preset.description;
    data[kind][key] = preset;
    return key;
  }
  for (const [name, raw] of presets.machine) {
    // Upstream's K1 0.8 file actually declares the K1 Max and its larger bed.
    if (name === 'Creality K1 0.8 nozzle') continue;
    if (raw.instantiation !== 'true') continue;
    const machine = resolve('machine', name), bed = machine.printable_area;
    // The studio places rectangular plates from their front-left corner.
    if (bed?.length !== 4 || bed[0] !== '0x0' || machine.nozzle_diameter.length !== 1) continue;
    const matching = kind => [...presets[kind].keys()].filter(key => {
      const preset = resolve(kind, key);
      return preset.instantiation === 'true' && preset.compatible_printers?.includes(name);
    }).sort();
    const processes = matching('process'), filaments = matching('filament');
    const pla = filaments.find(f => f.startsWith('Generic PLA @'));
    if (!pla || !processes.length) continue;
    const preferred = machine.default_print_profile;
    const defaultProcess = processes.includes(preferred) ? preferred : processes.find(p => p.includes('Standard')) ?? processes[0];
    keep('machine', name);
    for (const process of processes) {
      const key = keep('process', process);
      // Older profiles omit both options. The engine's 0.4 mm defaults
      // fail width validation on a 0.8 mm nozzle, even with standard infill.
      if (Number(machine.nozzle_diameter[0]) >= 0.8) {
        data.process[key].skeleton_infill_line_width ??= machine.nozzle_diameter[0];
        data.process[key].skin_infill_line_width ??= machine.nozzle_diameter[0];
      }
    }
    for (const filament of filaments) keep('filament', filament);
    data.printers.push({ name, vendor, model: machine.printer_model, nozzle: machine.nozzle_diameter[0], bed,
      height: Number(machine.printable_height), extruders: 1, defaultProcess, defaultFilaments: [pla], processes, filaments, output: 'gcode' });
  }
}
writeFileSync('presets/vendors.json', JSON.stringify(data));
console.log(`${data.printers.length} profiles for ${new Set(data.printers.map(p => p.model)).size} models`);
