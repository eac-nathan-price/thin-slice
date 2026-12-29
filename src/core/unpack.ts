import { unzipSync } from 'fflate';

export interface NamedFile { name: string; bytes: Uint8Array }
/** What the zips opened together may hold: as much as one 3MF may. */
const LIMITS = { bytes: 500e6, files: 500 };
const base = (path: string) => path.split(/[/\\]/).pop() ?? '';
export const isModelFile = (name: string): boolean => /\.(stl|obj|3mf)$/i.test(name);
/** A system's own notes beside each file, such as "__MACOSX/._part.stl": never a model. */
const hidden = (path: string) => path.split(/[/\\]/).some((part) => part.startsWith('.') || part === '__MACOSX');

/** The models among these files and inside the zips among them, in order, and what was left out. */
export function unpackModels(files: readonly NamedFile[]): { models: NamedFile[]; notes: string[] } {
  const models: NamedFile[] = [], notes: string[] = [], budget = { ...LIMITS };
  let other = 0;
  for (const file of files) {
    const name = base(file.name);
    if (hidden(name)) continue;
    if (isModelFile(name)) { models.push({ name, bytes: file.bytes }); continue; }
    if (!/\.zip$/i.test(name)) { other++; continue; }
    // Counted apart, so a zip that is refused uses up none of what the others may hold.
    const left = { ...budget };
    try {
      // Chosen by name and declared size, before anything is unpacked.
      const inside = unzipSync(file.bytes, { filter: (entry) => {
        if (hidden(entry.name) || !isModelFile(entry.name)) return false;
        if ((left.bytes -= entry.originalSize) < 0 || --left.files < 0) throw new RangeError();
        return true;
      } });
      Object.assign(budget, left);
      const found = Object.entries(inside).map(([path, bytes]) => ({ name: base(path), bytes }));
      if (!found.length) notes.push(`${name} has no STL, OBJ or 3MF files in it.`);
      models.push(...found);
    } catch (error) { notes.push(error instanceof RangeError ? `${name} is too big to open here.` : `${name} is not a readable zip file.`); }
  }
  if (other) notes.push(other === 1 ? 'Left out a file that is not STL, OBJ or 3MF.' : `Left out ${other} files that are not STL, OBJ or 3MF.`);
  return { models, notes };
}
