import { useEffect, useState } from 'preact/hooks';
import { unavailable, type CloudPrinter } from '../cloud/protocol';
import type { SlicedPlate, StudioSession } from '../core';
import models from '../core/model-ids.json';

interface Account { id: string; printers: CloudPrinter[] }

async function call(action: string, body: BodyInit, headers: Record<string, string> = {}) {
  const response = await fetch('/thin-slice/cloud/' + action, {
    method: 'POST', headers: { ...headers, 'X-Thin-Slice': '1' }, body, redirect: 'error', credentials: 'omit',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not contact Bambu Cloud.');
  return data;
}

interface CloudProps {
  session: StudioSession;
  result: SlicedPlate;
  close: () => void;
  busy: string;
  setBusy: (message: string) => void;
}
export function CloudPrint({ session, result, close, busy, setBusy }: CloudProps) {
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false);
  const [account, setAccount] = useState<Account>();
  const [device, setDevice] = useState(''), [slot, setSlot] = useState(''), [checked, setChecked] = useState(false);
  const [error, setError] = useState(''), [finished, setFinished] = useState('');
  const printer = session.library.printer(session.project.printer);
  const model = models[printer.model as keyof typeof models];
  const reason = (p: CloudPrinter) => unavailable(p, model, Number(printer.nozzle));
  useEffect(() => () => {
    if (account) void call('logout', '{}', { 'X-Session': account.id }).catch(() => {});
  }, [account]);

  const signIn = async () => {
    if (busy) return;
    setBusy(sent ? 'Looking up printers…' : 'Sending code…');
    setError('');
    try {
      if (sent) {
        const login = await call('login', JSON.stringify({ email, code }));
        setCode('');
        setAccount(login);
      } else {
        await call('code', JSON.stringify({ email }));
        setSent(true);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  };
  const print = async () => {
    if (!account || busy || !device || !slot || !checked) return;
    setBusy('Uploading and requesting print…');
    try {
      const { task } = await call('print', session.preparePrint(result.plate) as BodyInit, {
        'X-Session': account.id, 'X-Printer': device, 'X-Slot': slot, 'X-Confirm': 'print',
      });
      setFinished(`Cloud task ${task} was created. Check the printer to confirm it started. Firmware can still reject the task.`);
    } catch (e) {
      setFinished(`${(e as Error).message} Print unconfirmed. Check the printer and cloud history before trying again.`);
    } finally { setBusy(''); }
  };

  if (finished) return <><p role="status">{finished}</p><div class="print-actions"><button onClick={close}>Close</button></div></>;
  const supported = printer.extruders === 1 && Object.keys(result.filamentGrams).join() === '1';
  return <>
    <p>Direct printing is experimental. Bambu may reject Thin Slice or record a task without starting the printer.</p>
    {!supported ? <p>Direct printing supports a single nozzle and filament 1. Use Bambu Connect for other setups.</p> :
      !account ? <>
        <label>Bambu account email<input type="email" disabled={sent || !!busy} value={email} onInput={e => setEmail(e.currentTarget.value.trim())} /></label>
        {sent && <label>Email code<input type="text" inputMode="numeric" autoComplete="one-time-code" disabled={!!busy} value={code} onInput={e => setCode(e.currentTarget.value.trim())} /></label>}
        <small>Global accounts only. Sign-in lasts up to ten minutes on this computer.</small>
      </> : <>
        <label>Cloud printer<select value={device} disabled={!!busy} onChange={e => { setDevice(e.currentTarget.value); setChecked(false); }}>
          <option value="">Choose a printer</option>
          {account.printers.map(p => <option value={p.id} disabled={!!reason(p)}>{p.name} · {p.id.slice(-4)} · {reason(p) || 'Ready'}</option>)}
        </select></label>
        {!account.printers.some(p => !reason(p)) && <p>No idle printer matches this model and nozzle.</p>}
        <label>Filament source<select value={slot} disabled={!!busy} onChange={e => { setSlot(e.currentTarget.value); setChecked(false); }}>
          <option value="">Choose a spool</option><option value="-1">External spool</option>
          {[0, 1, 2, 3].map(i => <option value={i}>AMS A · slot {i + 1}</option>)}
        </select></label>
        <p>The sliced 3MF, including project geometry, will be uploaded to Bambu Cloud. This can start the printer immediately with bed leveling on.</p>
        <label class="confirm"><input type="checkbox" checked={checked} disabled={!device || !slot || !!busy} onChange={e => setChecked(e.currentTarget.checked)} />I checked the printer, nozzle, loaded filament and clear build plate.</label>
      </>}
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{busy}</p>}
    <div class="print-actions">
      <button disabled={!!busy} onClick={close}>Close</button>
      {supported && (account
        ? <button class="go" disabled={!checked || !!busy} onClick={print}>Upload and start print</button>
        : <button class="go" disabled={!!busy || !email || (sent && !code)} onClick={signIn}>{sent ? 'Sign in' : 'Email me a code'}</button>)}
    </div>
  </>;
}
