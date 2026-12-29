export interface CloudPrinter {
  id: string;
  name: string;
  model: string;
  nozzle: number;
  online: boolean;
  status: string;
}

export function unavailable(printer: CloudPrinter, model: string, nozzle: number): string {
  if (printer.model !== model) return 'Different printer model';
  if (!printer.online) return 'Offline';
  if (!['IDLE', 'SUCCESS', 'FINISH'].includes(printer.status)) return printer.status || 'Unknown status';
  if (printer.nozzle !== nozzle) return 'Different or unknown nozzle';
  return '';
}
