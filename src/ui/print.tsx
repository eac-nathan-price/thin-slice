import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { bambuConnectUrl } from '../client';
import type { SlicedPlate, StudioSession } from '../core';
import { CloudPrint } from './cloud';
import { Icon } from './icons';

interface PrintProps {
  session: StudioSession;
  result: SlicedPlate;
  single: boolean;
  close: () => void;
  download: (name: string, file: Uint8Array) => void;
}

// An absolute path stays in this tab. A browser can't learn it from a download.
let lastFolder = '';
export function PrintDialog({ session, result, single, close, download }: PrintProps) {
  const direct = import.meta.env.MODE === 'cloud' && window.top === window && location.hostname === '127.0.0.1';
  const [cloud, setCloud] = useState(direct);
  const [busy, setBusy] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [filename, setFilename] = useState('');
  const [folder, setFolder] = useState(lastFolder);
  const [error, setError] = useState('');
  const { project } = session, number = result.plate + 1;
  useLayoutEffect(() => { dialog.current!.showModal(); }, []);

  const save = () => {
    try {
      const file = session.preparePrint(result.plate);
      // A fresh name avoids opening a previous download when Chrome adds " (1)".
      const name = `Thin Slice - Plate ${number} - ${crypto.randomUUID().slice(0, 8)}.gcode.3mf`;
      download(name, file);
      setFilename(name);
    } catch (e) { setError((e as Error).message); }
  };

  const path = folder.trim().replace(/^"(.*)"$/, '$1').replaceAll('\\', '/').replace(/\/+$/, '');
  const directory = path.endsWith('/' + filename) ? path.slice(0, -filename.length - 1) : path;
  let link: string | undefined;
  if (filename && directory && !/\.3mf$/i.test(directory)) {
    try { link = bambuConnectUrl(`${directory}/${filename}`); } catch { /* Show the path hint below. */ }
  }

  return <dialog class="print" aria-label="Print plate" ref={dialog} onClose={close} onCancel={e => { if (busy) e.preventDefault(); }} onDrop={e => { e.preventDefault(); e.stopPropagation(); }} onKeyDown={(e) => e.stopPropagation()}>
    <div class="print-title"><Icon name="cloud" />Print plate {number}</div>
    {single && direct && <div class="print-options">
      <button disabled={!!busy} aria-pressed={cloud} onClick={() => setCloud(true)}>Bambu Cloud</button>
      <button disabled={!!busy} aria-pressed={!cloud} onClick={() => setCloud(false)}>Bambu Connect</button>
    </div>}
    <section>
      <strong>{project.name || 'Untitled'} · Plate {number}</strong>
      <div>{project.printer} · {project.bedType}</div>
      {Object.entries(result.filamentGrams).map(([slot, grams]) => {
        const filament = project.filaments[Number(slot) - 1];
        return filament && <div><i style={{ backgroundColor: filament.colour }} />{filament.preset.split(' @')[0]} · {grams.toFixed(1)} g</div>;
      })}
      {result.warning && <div role="alert">{result.warning}</div>}
    </section>
    {single && cloud ? <CloudPrint busy={busy} setBusy={setBusy} session={session} result={result} close={() => dialog.current!.close()} /> : <>
    {!single ? <p>Use <strong>Slice plate {number}</strong> first so only this plate’s G-code goes to the printer.</p> : <>
      <p>Save the print file, then open it in <a href="https://wiki.bambulab.com/en/software/bambu-connect" target="_blank" rel="noreferrer">Bambu Connect</a> for Windows or macOS.</p>
      {filename && <>
        <p>Wait for <strong>{filename}</strong> to finish downloading. Keep its name.</p>
        <label>Folder where you saved it
          <input spellcheck={false} autoComplete="off" value={folder} placeholder={String.raw`C:\Users\you\Downloads or /Users/you/Downloads`} onInput={(e) => setFolder(e.currentTarget.value)} />
        </label>
        {folder && !link && <div role="alert">Paste the full local folder path or the path to this exact file.</div>}
        <small>Browsers hide download locations. You can also import the file directly in Connect.</small>
      </>}
      <p>In Connect, sign in and select your cloud printer. Check the nozzle, filament mapping and clear build plate before pressing Send.</p>
    </>}
    {error && <p role="alert">{error}</p>}
    <div class="print-actions">
      <button onClick={() => dialog.current!.close()}>Close</button>
      {single && (!filename ? <button class="go" onClick={save}>Save print file</button>
        : link ? <a class="go" href={link} onClick={() => { lastFolder = directory; }}>Open Bambu Connect</a>
          : <button disabled>Open Bambu Connect</button>)}
    </div>
    </>}
  </dialog>;
}
