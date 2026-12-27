import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { version } from '../../package.json';
import models from './model-ids.json';
import type { PrinterEntry } from './presets';
import type { SliceOutcome } from './slice';

// This is a copy for the printer. The editable project keeps the format markers
// the local slicer needs to recognise per-part settings and plates.
const application = `Thin Slice ${version}`;
const invalid = 'Unexpected slicer output. Slice this plate again before printing.';

function replace(text: string, pattern: RegExp, value: string): string {
  if (!pattern.test(text)) throw new Error(invalid);
  return text.replace(pattern, value);
}

/** Only accepts the engine's result, never a 3MF from the file picker. */
export function printFile(slice: SliceOutcome, plate: number, printer: PrinterEntry): Uint8Array {
  const result = slice.plates[0];
  if (slice.plates.length !== 1 || !result || result.plate !== plate || !(result.grams > 0)) {
    throw new Error('Slice just the plate you want to print first.');
  }
  const model = models[printer.model as keyof typeof models];
  if (!model) throw new Error('This printer has no Bambu model ID.');
  const files = unzipSync(slice.file);
  const code = `Metadata/plate_${plate + 1}.gcode`, gcode = files[code];
  const root = '3D/3dmodel.model', info = 'Metadata/slice_info.config';
  if (!files[root] || !files[info] || !gcode || Object.keys(files).filter((key) => key.endsWith('.gcode')).length !== 1) throw new Error(invalid);

  // Keep XML namespace and format-version declarations. Only Application identifies the producer.
  files[root] = strToU8(replace(strFromU8(files[root]), /<metadata name="Application">[^<]*<\/metadata>/,
    `<metadata name="Application">${application}</metadata>`));
  let xml = strFromU8(files[info]);
  if (!xml.includes(`<metadata key="index" value="${plate + 1}"/>`)) throw new Error(invalid);
  xml = replace(xml, /<header>[\s\S]*?<\/header>/, `<header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Name" value="Thin Slice"/>
    <header_item key="X-BBL-Client-Version" value="${version}"/>
  </header>`);
  xml = replace(xml, /<metadata key="printer_model_id" value="[^"]*"\/>/, `<metadata key="printer_model_id" value="${model}"/>`);
  // The WASM engine can leave its weight format string in this field.
  files[info] = strToU8(xml.replace('key="weight" value="%.2f"', `key="weight" value="${result.grams.toFixed(2)}"`));

  // Replace the generator comment in place. Preserve every byte of the commands,
  // including line endings and offsets, then update the format's sidecar checksum.
  const header = strFromU8(gcode.subarray(0, 128), true);
  const line = /^; BambuStudio [\d.]+/m.exec(header);
  const comment = `; ${application}`;
  if (!line || line[0].length < comment.length) throw new Error(invalid);
  gcode.set(strToU8(comment.padEnd(line[0].length)), line.index);
  files[code + '.md5'] = strToU8(bytesToHex(md5(gcode)).toUpperCase());
  return zipSync(files, { level: 4 });
}
