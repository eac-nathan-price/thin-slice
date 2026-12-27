import type { CustomPrinter } from '../client';
import type { Preset, PresetData, PrinterEntry } from './presets';

// Conservative single-tool starting points. A build envelope alone does not
// establish compatibility with a proprietary job format or start sequence.
const reference: [string, string, number, number, number, 1.75 | 2.85, string?][] = [
  ['Prusa', 'MK4', 250, 210, 220, 1.75, 'Requires the Prusa Nextruder startup sequence.'],
  ['Prusa', 'MK4S', 250, 210, 220, 1.75, 'Requires the Prusa Nextruder startup sequence.'],
  ['Prusa', 'CORE One', 250, 220, 270, 1.75, 'Requires the Prusa Nextruder startup sequence.'],
  ['Prusa', 'XL', 360, 360, 360, 1.75, 'Requires a tool-specific startup sequence.'],
  ['Snapmaker', 'A150', 160, 160, 145, 1.75],
  ['Snapmaker', 'A250', 230, 250, 230, 1.75],
  ['Snapmaker', 'A350', 320, 350, 325, 1.75],
  ['Snapmaker', 'Artisan', 400, 400, 400, 1.75, 'Requires a dual-tool profile.'],
  ['Snapmaker', 'J1', 324, 200, 200, 1.75, 'Requires an IDEX profile.'],
  ['Snapmaker', 'U1', 270, 270, 270, 1.75, 'Requires a tool changer profile.'],
  ['Ultimaker', '2', 223, 223, 205, 2.85],
  ['Ultimaker', '2+', 223, 223, 205, 2.85],
  ['Ultimaker', '3', 233, 215, 200, 2.85, 'Requires Griffin packaging.'],
  ['Ultimaker', 'S5', 330, 240, 300, 2.85, 'Requires Griffin packaging.'],
  ['MakerBot', 'Replicator', 225, 145, 150, 1.75, 'Requires MakerBot-specific output.'],
  ['MakerBot', 'Replicator+', 295, 195, 165, 1.75, 'Requires MakerBot-specific output.'],
  ['MakerBot', 'Sketch', 150, 150, 150, 1.75, 'Requires MakerBot-specific output.'],
  ['MakerBot', 'Sketch Large', 220, 200, 250, 1.75, 'Requires MakerBot-specific output.'],
];

const materials = ['PLA', 'PETG', 'ABS', 'TPU'];
export function addTemplates(data: PresetData) {
  for (const [vendor, model, width, depth, height, filament, reason] of reference) {
    const spec: CustomPrinter = { name: model, width, depth, height, filament, nozzle: 0.4, heatedBed: true, firmware: 'marlin' };
    const entry = register(data, vendor, spec);
    if (reason) { entry.output = 'preview'; entry.note = 'Preview only. ' + reason; }
    else entry.note = vendor === 'Ultimaker' ? 'Marlin mode only. Uses 2.85 mm filament.' : 'Single extruder only. Review the generic Marlin start and end commands.';
  }
}

export function customPrinter(data: PresetData, input: CustomPrinter): PrinterEntry {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 60 || /[\x00-\x1f;@<>]/.test(name)) throw new Error('Enter a printer name of 1 to 60 characters without ; @ < or >.');
  if (data.index.printers.some(p => p.model.toLowerCase() === 'custom ' + name.toLowerCase())) throw new Error('A printer with this name already exists.');
  const { width, depth, height, nozzle, filament, firmware, heatedBed, startGcode, endGcode } = input;
  if (![width, depth, height].every(n => Number.isFinite(n) && n >= 10 && n <= 2000)) throw new Error('Build dimensions must be between 10 and 2000 mm.');
  if (!Number.isFinite(nozzle) || nozzle < 0.2 || nozzle > 1) throw new Error('Nozzle size must be between 0.2 and 1 mm.');
  if (![1.75, 2.85].includes(filament) || !['marlin', 'klipper'].includes(firmware) || typeof heatedBed !== 'boolean') throw new Error('Check filament, firmware and heated bed settings.');
  for (const code of [startGcode, endGcode]) if (code !== undefined && (typeof code !== 'string' || code.length > 16_384 || code.includes('\0'))) throw new Error('Check the start and end G-code.');
  const spec = { name, width, depth, height, nozzle, filament, firmware, heatedBed, startGcode, endGcode };
  const printer = register(data, 'Custom', spec);
  printer.custom = spec;
  printer.note = `${firmware === 'marlin' ? 'Marlin' : 'Klipper'} · ${filament} mm filament · ${heatedBed ? 'Heated' : 'Unheated'} bed`;
  return printer;
}

function register(data: PresetData, vendor: string, spec: CustomPrinter): PrinterEntry {
  const { width, depth, height, nozzle, filament, heatedBed, firmware } = spec;
  const model = vendor + ' ' + spec.name, name = `${model} ${nozzle} nozzle`;
  const bed = ['0x0', width + 'x0', width + 'x' + depth, '0x' + depth];
  const filaments = materials.map(material => {
    const key = `Generic ${material} @Thin Slice ${filament}`;
    data.filament[key] ??= { inherits: `Generic ${material} @Prusa`, filament_diameter: [String(filament)], filament_max_volumetric_speed: [material === 'TPU' ? '2' : '6'] };
    return key;
  });
  const processes = [0.5, 0.3, 0.7].map((ratio, index) => {
    const layer = (ratio * nozzle).toFixed(2);
    const key = `${layer}mm ${['Standard', 'Fine', 'Draft'][index]} @Thin Slice ${nozzle}`;
    const widths: Preset = {
      support_line_width: String(nozzle), skeleton_infill_line_width: String(nozzle), skin_infill_line_width: String(nozzle),
    };
    for (const option of Object.keys(data.process['Prusa/fdm_process_common']!)) if (option.endsWith('line_width')) widths[option] = String(nozzle);
    data.process[key] ??= {
      inherits: 'Prusa/fdm_process_common', ...widths,
      layer_height: layer, initial_layer_print_height: String(Math.min(0.25, nozzle / 2)),
      initial_layer_speed: '20', initial_layer_infill_speed: '20', outer_wall_speed: '30', inner_wall_speed: '40',
      sparse_infill_speed: '45', internal_solid_infill_speed: '45', top_surface_speed: '30', travel_speed: '90',
      support_speed: '40', support_interface_speed: '30', enable_prime_tower: '0',
    };
    return key;
  });
  const start = ['G90', 'M83', ...(heatedBed ? ['M190 S[bed_temperature_initial_layer_single]'] : []),
    'G28', 'M109 S[nozzle_temperature_initial_layer]', 'G92 E0'].join('\n');
  const end = ['M400', 'M104 S0', ...(heatedBed ? ['M140 S0'] : []), 'M107', 'M84'].join('\n');
  data.machine[name] = {
    inherits: 'Prusa/fdm_machine_common', printer_model: model, printer_variant: String(nozzle),
    printable_area: bed, printable_height: String(height), nozzle_diameter: [String(nozzle)],
    min_layer_height: [String(nozzle * 0.2)], max_layer_height: [String(nozzle * 0.8)],
    default_print_profile: processes[0]!, default_filament_profile: [filaments[0]!],
    gcode_flavor: firmware, exclude_object: '0', use_relative_e_distances: '1', single_extruder_multi_material: '0',
    machine_start_gcode: spec.startGcode?.trim() || start, machine_end_gcode: spec.endGcode?.trim() || end,
  };
  const printer: PrinterEntry = { name, model, vendor, output: 'gcode', nozzle: String(nozzle), bed, height, extruders: 1,
    defaultProcess: processes[0]!, defaultFilaments: [filaments[0]!], processes, filaments };
  data.index.printers.push(printer);
  return printer;
}
