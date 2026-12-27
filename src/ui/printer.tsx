import { useRef, useState } from 'preact/hooks';
import type { CustomPrinter } from '../client';
import { BEDS, type PresetLibrary, type StudioSession } from '../core';

const storageKey = 'thin-slice.custom-printers.v1';
function saved(): CustomPrinter[] {
  const list = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  return Array.isArray(list) ? list : [];
}

export function restorePrinters(library: PresetLibrary) {
  let list: CustomPrinter[];
  try { list = saved(); } catch { return; }
  for (const spec of list) {
    try { library.addCustomPrinter(spec); } catch { /* Skip individual invalid or duplicate profiles. */ }
  }
}

export function PrinterSetup({ session }: { session: StudioSession }) {
  const { library, project } = session, printer = library.printer(project.printer);
  const { width, depth } = library.bedSize(printer);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState(''), [warning, setWarning] = useState('');
  const groups = new Map<string, Set<string>>();
  for (const p of library.printers) {
    const brand = p.vendor ?? 'Bambu Lab';
    if (!groups.has(brand)) groups.set(brand, new Set());
    groups.get(brand)!.add(p.model);
  }
  const pick = (model: string, nozzle: string) => {
    const list = library.printers.filter(p => p.model === model);
    session.setPrinter((list.find(p => p.nozzle === nozzle) ?? list.find(p => p.nozzle === '0.4') ?? list[0]!).name);
  };
  function create(form: HTMLFormElement) {
    const data = new FormData(form), field = (key: string) => String(data.get(key) ?? '');
    try {
      const entry = library.addCustomPrinter({
        name: field('name'), width: Number(field('width')), depth: Number(field('depth')), height: Number(field('height')),
        nozzle: Number(field('nozzle')), filament: field('filament') === '2.85' ? 2.85 : 1.75,
        firmware: field('firmware') === 'klipper' ? 'klipper' : 'marlin', heatedBed: data.has('heatedBed'),
        startGcode: field('start'), endGcode: field('end'),
      });
      session.setPrinter(entry.name);
      try { localStorage.setItem(storageKey, JSON.stringify([...saved(), entry.custom])); }
      catch { setWarning('Browser storage unavailable. This printer is available for this session only.'); }
      form.reset();
      dialog.current!.close();
    } catch (e) { setError((e as Error).message); }
  }
  return <>
    <div class="printer-title"><h2>Printer</h2><button onClick={() => { setError(''); dialog.current!.showModal(); }}>+ Custom printer</button></div>
    <label>Model<select aria-label="Model" title={printer.model} value={printer.model} onChange={e => pick(e.currentTarget.value, printer.nozzle)}>
      {[...groups].map(([brand, models]) => <optgroup label={brand}>{[...models].sort().map(model => <option value={model}>{model}</option>)}</optgroup>)}
    </select></label>
    <label>Nozzle<select value={printer.nozzle} onChange={e => pick(printer.model, e.currentTarget.value)}>{library.printers.filter(p => p.model === printer.model).map(p => <option value={p.nozzle}>{p.nozzle} mm</option>)}</select></label>
    {printer.custom?.heatedBed !== false && <label>Plate<select value={project.bedType} onChange={e => { const bedType = e.currentTarget.value; session.edit('Plate type', p => ({ ...p, bedType })); }}>{BEDS.map(b => <option>{b}</option>)}</select></label>}
    {printer.output && <div class="printer-info">{width} × {depth} × {printer.height} mm · {printer.output === 'preview' ? 'Preview only' : 'G-code'}
      {printer.note && <small>{printer.note.replace(/^Preview only\. /, '')}</small>}
    </div>}
    {warning && <small role="alert">{warning}</small>}
    <dialog ref={dialog} aria-label="Custom printer" class="print custom" onDrop={e => e.stopPropagation()}>
      <form onSubmit={e => { e.preventDefault(); create(e.currentTarget); }}>
        <strong class="print-title">Custom printer</strong>
        <p>Single extruder with a rectangular bed and front-left origin. Saved in this browser.</p>
        <label>Printer name<input name="name" placeholder="Workshop printer" maxLength={60} required /></label>
        <div class="dimensions">{['Width', 'Depth', 'Height'].map((axis, i) =>
          <label>{axis} (mm)<input name={axis.toLowerCase()} type="number" min="10" max="2000" step="0.1" defaultValue={i === 2 ? '250' : '220'} required /></label>)}</div>
        <div class="dimensions">
          <label>Nozzle (mm)<input name="nozzle" type="number" min="0.2" max="1" step="0.01" defaultValue="0.4" required /></label>
          <label>Filament (mm)<select name="filament"><option>1.75</option><option>2.85</option></select></label>
          <label>Firmware<select name="firmware"><option value="marlin">Marlin</option><option value="klipper">Klipper</option></select></label>
        </div>
        <label class="confirm"><input name="heatedBed" type="checkbox" defaultChecked /> Heated bed</label>
        <details><summary>Start and end G-code</summary>
          <p>Leave blank for generic commands. Each override replaces the corresponding sequence. Use absolute positioning and relative extrusion.</p>
          <label>Start G-code<textarea name="start" rows={4} maxLength={16384} placeholder="Heat bed if enabled, home, heat nozzle" /></label>
          <label>End G-code<textarea name="end" rows={3} maxLength={16384} placeholder="Turn off heaters, fan and motors" /></label>
        </details>
        <p>Review travel limits, temperatures and machine commands before printing.</p>
        {error && <div role="alert">{error}</div>}
        <div class="print-actions"><button type="button" onClick={() => dialog.current!.close()}>Cancel</button><button type="submit" class="go">Add printer</button></div>
      </form>
    </dialog>
  </>;
}
