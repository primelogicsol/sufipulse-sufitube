import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from '@/lib/server-data-dir';

// Historical baseline supplied and confirmed by the site owner.
// Do not generate artificial visits or apply scheduled increments.
const BASELINE = 156892;
const filename = process.env.NODE_ENV === 'production' ? 'portal-visitors.sqlite' : 'portal-visitors-local.sqlite';
let connection: DatabaseSync | undefined;
function store() {
  if (connection) return connection;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, filename));
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    db.exec('CREATE TABLE IF NOT EXISTS portal_counter (id INTEGER PRIMARY KEY CHECK(id=1), historical_baseline INTEGER NOT NULL, measured INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS portal_visitor_days (session_hash TEXT PRIMARY KEY, recorded_at TEXT NOT NULL);');
    db.prepare('INSERT OR IGNORE INTO portal_counter(id,historical_baseline,measured) VALUES(1,?,0)').run(BASELINE);
    connection = db;
    return db;
  } catch (error) { db.close(); throw error; }
}
export function getPortalVisitorTotal(): number {
  const row = store().prepare('SELECT historical_baseline + measured AS total FROM portal_counter WHERE id=1').get();
  if (!row) throw new Error('Portal counter unavailable');
  return Number(row.total);
}
export function recordPortalVisitor(sessionHash: string): number {
  if (!/^[a-f0-9]{16}$/.test(sessionHash)) throw new Error('Invalid session hash');
  const db = store();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare('INSERT OR IGNORE INTO portal_visitor_days(session_hash,recorded_at) VALUES(?,?)').run(sessionHash,new Date().toISOString());
    if (result.changes) db.exec('UPDATE portal_counter SET measured=measured+1 WHERE id=1');
    // Day hashes change daily; retain enough history for in-flight duplicate suppression.
    db.prepare('DELETE FROM portal_visitor_days WHERE recorded_at < ?').run(new Date(Date.now()-7*86400000).toISOString());
    const total = getPortalVisitorTotal();
    db.exec('COMMIT');
    return total;
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}
