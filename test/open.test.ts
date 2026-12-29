import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { boxMesh, instanceBounds, StudioSession, writeProject, type Project } from '../src/core';
import { library, runEngine } from './support';
const session = () => new StudioSession({ library, engine: runEngine, printer: 'Bambu Lab P1S 0.4 nozzle' });
const cube = (size: number) => { const { positions, indices } = boxMesh(size, size, 10), lines: string[] = []; for (let i = 0; i < positions.length; i += 3) lines.push(`v ${positions[i]} ${positions[i + 1]} ${positions[i + 2]}`); for (let i = 0; i < indices.length; i += 3) lines.push(`f ${indices[i]! + 1} ${indices[i + 1]! + 1} ${indices[i + 2]! + 1}`); return strToU8(lines.join('\n')); };
const stl = (size: number) => { const { positions, indices } = boxMesh(size, size, 10), bytes = new Uint8Array(84 + (indices.length / 3) * 50), view = new DataView(bytes.buffer); view.setUint32(80, indices.length / 3, true); indices.forEach((corner, i) => { for (const axis of [0, 1, 2]) view.setFloat32(96 + Math.floor(i / 3) * 50 + (i % 3) * 12 + axis * 4, positions[corner * 3 + axis]!, true); }); return bytes; };
const project3mf = () => { const s = session(); s.addMesh('knob', boxMesh(15, 15, 15)); return writeProject(library, s.project); };
const names = (p: Project) => p.objects.map((o) => o.name);
const overlaps = (p: Project) => { const boxes = p.objects.flatMap((o) => o.instances.map((i) => ({ plate: i.plate, ...instanceBounds(o, i.matrix) }))); return boxes.some((a, n) => boxes.slice(n + 1).some((b) => a.plate === b.plate && [0, 1].every((axis) => a.min[axis]! < b.max[axis]! && b.min[axis]! < a.max[axis]!))); };

describe('opening many files at once', () => {
  it('takes a zip and loose files of every type together, spread over the plates, as one step', () => {
    const s = session(), zip = zipSync({ 'parts/wing.stl': stl(180), 'tail.obj': cube(20), 'readme.txt': strToU8('hi'), '__MACOSX/parts/._wing.stl': strToU8('x') });
    let changes = 0;
    s.subscribe(() => changes++);
    expect(s.openAll([{ name: 'knob.3mf', bytes: project3mf() }, { name: 'dragon.ZIP', bytes: zip }, { name: 'base.stl', bytes: stl(180) }]).notes).toEqual([]);
    expect(names(s.project)).toEqual(['knob', 'wing', 'tail', 'base']);
    expect(s.project.plates).toHaveLength(2);
    expect(overlaps(s.project)).toBe(false);
    expect([changes, s.undoLabel]).toEqual([1, 'Open 4 files']);
    s.undo();
    expect(s.project.objects).toEqual([]);
  });
  it('names what it could not open, and opens the rest', () => {
    const s = session();
    const { notes } = s.openAll([{ name: 'broken.stl', bytes: strToU8('x') }, { name: 'bad.zip', bytes: strToU8('x') }, { name: 'notes.zip', bytes: zipSync({ 'readme.txt': strToU8('hi') }) }, { name: 'plan.pdf', bytes: strToU8('x') }, { name: 'good.obj', bytes: cube(20) }]);
    expect(names(s.project)).toEqual(['good']);
    expect(s.undoLabel).toBe('Add good');
    expect(notes).toEqual(['bad.zip is not a readable zip file.', 'notes.zip has no STL, OBJ or 3MF files in it.', 'Left out a file that is not STL, OBJ or 3MF.', expect.stringMatching(/^broken\.stl: /)]);
  });
  it('changes nothing and says why when nothing opens', () => {
    const s = session(), before = s.project;
    expect(() => s.openAll([{ name: 'plan.pdf', bytes: strToU8('x') }])).toThrow('Left out a file');
    expect(() => s.openAll([])).toThrow('Open an STL, OBJ or 3MF file, or a zip of them.');
    expect(s.project).toBe(before);
  });
  it('keeps models that are too big for the plate, and says so', () => {
    const s = session();
    expect(s.openAll([{ name: 'huge.stl', bytes: stl(400) }, { name: 'small.stl', bytes: stl(10) }]).notes).toEqual(['huge is too big for this build plate.']);
    expect(names(s.project)).toEqual(['huge', 'small']);
  });
  it('lays out the models that fit when one does not, wherever it comes in the pick', () => {
    for (const at of [0, 1, 3]) {
      const s = session(), files = [{ name: 'a.stl', bytes: stl(30) }, { name: 'b.obj', bytes: cube(30) }, { name: 'knob.3mf', bytes: project3mf() }];
      files.splice(at, 0, { name: 'huge.stl', bytes: stl(400) });
      expect(s.openAll(files).notes).toEqual(['huge is too big for this build plate.']);
      expect(s.project.objects).toHaveLength(4);
      expect(overlaps(s.project)).toBe(false);
    }
  });
  it('makes room for one more model, and leaves the layout alone when it lands clear', () => {
    const s = session();
    s.openAll([{ name: 'first.stl', bytes: stl(30) }]);
    s.openAll([{ name: 'second.zip', bytes: zipSync({ 'second.stl': stl(30) }) }]);
    expect(overlaps(s.project)).toBe(false);
    const placed = s.project.objects.map((o) => o.instances[0]!.matrix);
    s.openAll([{ name: 'tiny.stl', bytes: stl(2) }]);
    expect(s.project.objects.slice(0, 2).map((o) => o.instances[0]!.matrix)).toEqual(placed);
  });
  it('still opens a good zip after one that is too big', () => {
    const bomb = zipSync({ 'a.stl': stl(10) }), view = new DataView(bomb.buffer, bomb.byteOffset);
    view.setUint32(view.getUint32(bomb.length - 22 + 16, true) + 24, 3_000_000_000, true);
    const s = session();
    expect(s.openAll([{ name: 'bomb.zip', bytes: bomb }, { name: 'good.zip', bytes: zipSync({ 'good.stl': stl(10) }) }]).notes).toEqual(['bomb.zip is too big to open here.']);
    expect(names(s.project)).toEqual(['good']);
  });
  it('refuses a zip that says it unfolds past the limit, before unpacking it', () => {
    const bytes = zipSync({ 'a.stl': stl(10) }), view = new DataView(bytes.buffer, bytes.byteOffset);
    view.setUint32(view.getUint32(bytes.length - 22 + 16, true) + 24, 3_000_000_000, true); // The size the archive claims.
    expect(() => session().openAll([{ name: 'bomb.zip', bytes }])).toThrow('bomb.zip is too big to open here.');
  });
});
