import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const PART_C_ARCHIVE = path.resolve(process.cwd(), '.data', 'protected-part-c');
function sha256(file: string): string {
  const h = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let n: number;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) h.update(buffer.subarray(0,n));
    return h.digest('hex');
  } finally { fs.closeSync(fd); }
}

// Immutable-by-convention, content-addressed recovery copies outside draft cleanup.
export function preservePartC(source?: string): string | undefined {
  if (!source) return;
  const file = path.resolve(source);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('Part C protection: source missing; operation blocked.');
  const hash = sha256(file);
  fs.mkdirSync(PART_C_ARCHIVE, { recursive: true });
  const destination = path.join(PART_C_ARCHIVE, hash + '.mp4');
  if (!fs.existsSync(destination)) {
    const tmp = destination + '.' + randomUUID() + '.tmp';
    try {
      fs.copyFileSync(file, tmp, fs.constants.COPYFILE_EXCL);
      if (sha256(tmp) !== hash) throw new Error('Part C backup verification failed');
      try { fs.linkSync(tmp, destination); }
      catch (e: any) { if (e.code !== 'EEXIST') throw e; }
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  if (sha256(destination) !== hash) throw new Error('Part C archive integrity failed; operation blocked.');
  return destination;
}

export function assertSafeDraftDeletion(dir: string) {
  const candidate = path.resolve(dir);
  for (const target of [PART_C_ARCHIVE, path.resolve(process.cwd(), '.data', 'shared-assets')]) {
    const relative = path.relative(candidate, target);
    const reverse = path.relative(target, candidate);
    const inside = (p: string) => p === '' || (!p.startsWith('..' + path.sep) && p !== '..' && !path.isAbsolute(p));
    if (inside(relative) || inside(reverse)) throw new Error('Protected media directory cannot be deleted as a draft.');
  }
  if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) throw new Error('Linked draft directory cannot be deleted.');
}

export function preserveDraftPartC(dir: string, activeSource?: string) {
  assertSafeDraftDeletion(dir);
  if (activeSource) preservePartC(activeSource);
  const videos = path.join(dir, 'video');
  if (fs.existsSync(videos)) {
    if (fs.lstatSync(videos).isSymbolicLink()) throw new Error('Linked video directory cannot be deleted.');
    for (const entry of fs.readdirSync(videos, { withFileTypes: true })) {
      if (entry.isFile() && /^canva_part_c_.*\.mp4$/i.test(entry.name)) preservePartC(path.join(videos, entry.name));
    }
  }
}
