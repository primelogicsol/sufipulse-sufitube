import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './server-data-dir';

interface EntityCacheEntry {
  mtimeMs: number;
  records: any[];
  byId: Map<string, any>;
}

const entityCache = new Map<string, EntityCacheEntry>();

function validateEntity(entity: string): void {
  if (!/^[a-z0-9_-]+$/.test(entity)) {
    throw new Error(`Invalid entity name: ${entity}`);
  }
}

function filePath(entity: string): string {
  validateEntity(entity);
  return path.join(DATA_DIR, `${entity}.json`);
}

function buildEntry(mtimeMs: number, records: any[]): EntityCacheEntry {
  const byId = new Map<string, any>();
  for (const r of records) {
    if (r && typeof r.id === 'string') {
      byId.set(r.id, r);
    }
  }
  return { mtimeMs, records, byId };
}

function getCachedEntry(entity: string): EntityCacheEntry {
  try {
    const fp = filePath(entity);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fp);
    } catch {
      entityCache.delete(entity);
      return { mtimeMs: 0, records: [], byId: new Map() };
    }

    const cached = entityCache.get(entity);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached;
    }

    const raw = fs.readFileSync(fp, 'utf8');
    const parsed = raw ? JSON.parse(raw) : [];
    const records = Array.isArray(parsed) ? parsed : [];
    const entry = buildEntry(stat.mtimeMs, records);
    entityCache.set(entity, entry);
    return entry;
  } catch (e) {
    console.error(`[entity-storage] Failed to read ${entity}:`, e);
    return { mtimeMs: 0, records: [], byId: new Map() };
  }
}

function readAll<T extends { id: string }>(entity: string): T[] {
  // Shallow array copy prevents callers from mutating cached array order via .sort() / .push()
  return [...(getCachedEntry(entity).records as T[])];
}

function writeAll<T>(entity: string, records: T[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const fp = filePath(entity);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
  try {
    const stat = fs.statSync(fp);
    entityCache.set(entity, buildEntry(stat.mtimeMs, [...records]));
  } catch {
    entityCache.delete(entity);
  }
}

export function entityGetAll<T extends { id: string }>(entity: string): T[] {
  return readAll<T>(entity);
}

export function entityGetById<T extends { id: string }>(entity: string, id: string): T | undefined {
  return getCachedEntry(entity).byId.get(id) as T | undefined;
}

export function entityCreate<T extends { id: string }>(entity: string, data: Omit<T, 'id'>): T {
  const records = readAll<T>(entity);
  const record = {
    ...data,
    id: `${entity}_${crypto.randomUUID()}`,
    created_at: (data as any).created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  } as unknown as T;
  records.push(record);
  writeAll(entity, records);
  return record;
}

export function entityUpdate<T extends { id: string }>(
  entity: string,
  id: string,
  patch: Partial<Omit<T, 'id'>>
): T | null {
  const records = readAll<T>(entity);
  const idx = records.findIndex((r) => r.id === id);
  if (idx === -1) return null;
  records[idx] = { ...records[idx], ...patch, id, updated_at: new Date().toISOString() } as T;
  writeAll(entity, records);
  return records[idx];
}

export function entityDelete(entity: string, id: string): boolean {
  const records = readAll<{ id: string }>(entity);
  const idx = records.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  records.splice(idx, 1);
  writeAll(entity, records);
  return true;
}

export function resolveContributorPublicName(id: string | null | undefined, fallback?: string): string {
  if (!id) return fallback || 'Contributor information unavailable';

  const idParts = id.split('_');
  if (idParts.length >= 2 && ['writers', 'vocalists', 'contributors', 'producers'].includes(idParts[0])) {
    try {
      const entityType = idParts[0];
      const record = entityGetById<any>(entityType, id);
      if (record) {
        return (
          record.public_name ||
          record.professional_name ||
          record.name ||
          record.full_name ||
          fallback ||
          'Contributor information unavailable'
        );
      }
    } catch {
      // Ignore
    }
    return fallback || 'Contributor information unavailable';
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return fallback || 'Contributor information unavailable';
  }

  return id;
}

// RJ-specific mutation: strict parsing, serialized writes and cache invalidation.
export function entityAtomicMutation<T extends {id:string},R>(entity:string,mutate:(records:T[])=>R):R {
 if(entity!=='radio_hosts')throw Error('Unsupported atomic entity');
 fs.mkdirSync(DATA_DIR,{recursive:true});
 const fp=filePath(entity),lock=fp+'.lock',tmp=fp+'.tmp',fd=fs.openSync(lock,'wx');
 try {
  const records=fs.existsSync(fp)?JSON.parse(fs.readFileSync(fp,'utf8')):[];
  if(!Array.isArray(records)||records.some(r=>!r||typeof r.id!=='string'))throw Error('Invalid entity registry');
  const result=mutate(records as T[]);
  fs.writeFileSync(tmp,JSON.stringify(records,null,2),{mode:0o600});
  fs.renameSync(tmp,fp);entityCache.delete(entity);return result;
 }finally{fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);fs.unlinkSync(lock);}
}
