import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PART_C_ARCHIVE } from './part-c-protection';

const ROOT = path.resolve(process.env.SUFIPULSE_ATMOSPHERE_DIR || path.join(process.cwd(), '.data', 'atmosphere'));
const CONFIG = path.join(ROOT, 'settings.json');
const ORIGINAL = '34f1b90126be86bad035142da2ecae72b49b4e0bf287d9c4f21ea28866d8c6fc';
const validHash = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
export type AtmosphereSettings = { enabled: boolean; rightsConfirmed: boolean; sourceVersion: string; volume: number };
export function readAtmosphere(): AtmosphereSettings {
  try {
    const s = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    if (validHash(s.sourceVersion) && typeof s.volume === 'number' && s.volume >= 0 && s.volume <= 100)
      return { enabled: s.enabled === true, rightsConfirmed: s.rightsConfirmed === true, sourceVersion: s.sourceVersion, volume: s.volume };
  } catch {}
  return { enabled: true, rightsConfirmed: false, sourceVersion: ORIGINAL, volume: 20 };
}
export function audioFile(version: string) { if (!validHash(version)) throw Error('Invalid version'); return path.join(ROOT, version + '.m4a'); }
export function publicAtmosphere(request: Request) {
  const s = readAtmosphere();
  const local = process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1','[::1]'].includes(new URL(request.url).hostname);
  return { ...s, available: s.enabled && (s.rightsConfirmed || local) && fs.existsSync(audioFile(s.sourceVersion)) };
}
export function protectedVersions() {
  try { return fs.readdirSync(PART_C_ARCHIVE).filter(n => /^[a-f0-9]{64}\.mp4$/.test(n)).map(n => n.slice(0,-4)); } catch { return []; }
}
export async function prepareAtmosphere(version: string) {
  if (!validHash(version)) throw Error('Invalid source version');
  const source = path.join(PART_C_ARCHIVE, version + '.mp4');
  if (!fs.existsSync(source)) throw Error('Protected Part C source not found');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(source)) hash.update(chunk as Buffer);
  if (hash.digest('hex') !== version) throw Error('Protected source fingerprint mismatch');
  fs.mkdirSync(ROOT, { recursive: true });
  const out = audioFile(version);
  if (fs.existsSync(out)) return;
  const tmp = path.join(ROOT, randomUUID() + '.m4a');
  try {
    const win = path.join(process.env.LOCALAPPDATA || '', 'Microsoft','WinGet','Links','ffmpeg.exe');
    const ffmpeg = process.env.FFMPEG_PATH || (process.platform === 'win32' && fs.existsSync(win) ? win : 'ffmpeg');
    await promisify(execFile)(ffmpeg, ['-nostdin','-v','error','-i',source,'-map','0:a:0','-vn','-c:a','aac','-b:a','128k','-movflags','+faststart',tmp], {timeout:120000});
    if (fs.statSync(tmp).size < 1024) throw Error('Audio extraction failed');
    try { fs.linkSync(tmp, out); } catch (e: any) { if (e.code !== 'EEXIST') throw e; }
  } finally { fs.rmSync(tmp,{force:true}); }
}
export function saveAtmosphere(s: AtmosphereSettings) {
  fs.mkdirSync(ROOT,{recursive:true});
  const tmp = CONFIG + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp,JSON.stringify(s,null,2),{flag:'wx'}); fs.renameSync(tmp,CONFIG); } finally { fs.rmSync(tmp,{force:true}); }
}
