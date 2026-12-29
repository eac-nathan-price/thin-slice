/** Far above any real folder of models; a drive dropped by mistake is over it. */
const MOST = 2000;
/** Every file dropped, with those inside dropped folders at any depth. */
export async function droppedFiles(transfer: DataTransfer): Promise<File[]> {
  // Both are taken before anything is awaited: the drop is empty after that.
  const loose = [...transfer.files], entries = [...transfer.items].flatMap((item) => (item.kind === 'file' && item.webkitGetAsEntry()) || []);
  if (!entries.some((entry) => entry.isDirectory)) return loose;
  const files: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (files.length >= MOST) return;
    if (entry.isFile) { const file = await new Promise<File | undefined>((done) => (entry as FileSystemFileEntry).file(done, () => done(undefined))); if (file) files.push(file); return; }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A folder answers a hundred or so at a time, then none.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done) => reader.readEntries(done, () => done([])));
      if (!some.length) return;
      for (const child of some.sort((a, b) => a.name.localeCompare(b.name))) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return files;
}
