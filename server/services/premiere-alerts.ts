import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from '@/lib/server-data-dir';
import { sendEmail } from '@/app/lib/email';

export type PremierePlatform = 'sufitube' | 'sufiwave' | 'sufi-fm';
export type PremiereScope = PremierePlatform | 'all';
type Subscriber = { email: string; source?: string; category?: PremiereScope; releaseId?: string; subscribedAt?: string; token?: string };
type Notice = { id:string; platform:PremierePlatform; title:string; message:string; created_at:string; actor:string; event_key:string };
export const platforms: PremierePlatform[] = ['sufitube','sufiwave','sufi-fm'];
const labels = { sufitube:'SufiTube', sufiwave:'SufiWave', 'sufi-fm':'Sufi FM' };
const categoryUrls = { sufitube:'video', sufiwave:'audio', 'sufi-fm':'radio' };
export const normalizeEmail = (email:string) => email.trim().toLowerCase();
const subscriberFile = () => path.join(process.cwd(), '.data', 'subscribers.json');
export function readPremiereSubscribers(): Subscriber[] {
  const file = subscriberFile();
  if (!fs.existsSync(file)) return [];
  const records: unknown = JSON.parse(fs.readFileSync(file,'utf8'));
  if (!Array.isArray(records)) throw new Error('Invalid subscriber store');
  return records as Subscriber[];
}
function saveSubscribers(records:Subscriber[]) {
  const file = subscriberFile();
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp,JSON.stringify(records,null,2),{encoding:'utf8',mode:0o600}); fs.renameSync(tmp,file); }
  finally { if(fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}
function platformRows(records:Subscriber[]) {
  return records.filter(s=>s && typeof s.email==='string' && s.source==='premiere-notify' && (s.category==='all'||platforms.includes(s.category as PremierePlatform)));
}
export function userPremiereScopes(email:string) {
  return [...new Set(platformRows(readPremiereSubscribers()).filter(s=>normalizeEmail(s.email)===normalizeEmail(email)).map(s=>s.category!))];
}
export function setUserPremiereSubscription(email:string, subscribe:boolean) {
  const normalized=normalizeEmail(email), records=readPremiereSubscribers();
  const mine=(s:Subscriber)=>s && typeof s.email==='string' && normalizeEmail(s.email)===normalized && s.source==='premiere-notify' && !!s.category && (s.category==='all'||platforms.includes(s.category));
  if(subscribe){
    if(!records.some(s=>mine(s)&&s.category==='all')) {
      records.push({email:normalized,source:'premiere-notify',category:'all',subscribedAt:new Date().toISOString(),token:randomBytes(32).toString('hex')});
      saveSubscribers(records);
    }
  } else {
    const remaining=records.filter(s=>!mine(s)); if(remaining.length!==records.length)saveSubscribers(remaining);
  }
  return userPremiereScopes(email);
}
export function unsubscribePremierePlatformsWithToken(email:string, token:string) {
  const normalized=normalizeEmail(email), records=readPremiereSubscribers();
  const rows=platformRows(records).filter(s=>normalizeEmail(s.email)===normalized);
  if(!rows.some(s=>s.token===token && !!token))return false;
  setUserPremiereSubscription(normalized,false);return true;
}
function recipients(platform:PremierePlatform) {
  const found=new Map<string,Subscriber>();
  for(const s of platformRows(readPremiereSubscribers())){
    if(s.category!=='all'&&s.category!==platform)continue;
    const email=normalizeEmail(s.email);
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))continue;
    const previous=found.get(email);
    if(!previous||s.category==='all'||(!previous.token&&s.token))found.set(email,s);
  }
  return found;
}
export function premiereEmailReady(){
  // Do not send real emails from localhost unless explicitly enabled.
  if(process.env.NODE_ENV!=='production'&&process.env.PREMIERE_ALERT_EMAIL_ENABLED!=='true')return false;
  const provider=process.env.EMAIL_PROVIDER;
  return provider==='smtp'?!!(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS):
    provider==='resend'?!!process.env.RESEND_API_KEY:provider==='sendgrid'?!!process.env.SENDGRID_API_KEY:false;
}
let connection:DatabaseSync|undefined;
function store(){
  if(connection)return connection;
  fs.mkdirSync(DATA_DIR,{recursive:true});
  const file=process.env.NODE_ENV==='production'?'premiere-alerts.sqlite':'premiere-alerts-local.sqlite';
  const db=new DatabaseSync(path.join(DATA_DIR,file));
  try{
    db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    db.exec("CREATE TABLE IF NOT EXISTS premiere_notices (id TEXT PRIMARY KEY, platform TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL, actor TEXT NOT NULL, event_key TEXT NOT NULL UNIQUE); CREATE TABLE IF NOT EXISTS premiere_deliveries (notice_id TEXT NOT NULL REFERENCES premiere_notices(id), email TEXT NOT NULL, read_at TEXT, email_state TEXT NOT NULL DEFAULT 'pending' CHECK(email_state IN ('pending','sending','sent','uncertain','unsubscribed')), updated_at TEXT NOT NULL, PRIMARY KEY(notice_id,email)); CREATE INDEX IF NOT EXISTS premiere_inbox_email ON premiere_deliveries(email,notice_id); CREATE INDEX IF NOT EXISTS premiere_delivery_queue ON premiere_deliveries(notice_id,email_state);");
    connection=db;return db;
  }catch(error){db.close();throw error;}
}
export function publishPremiereNotice(input:{platform:PremierePlatform;title:string;message:string;actor:string;eventKey?:string}) {
  if(!platforms.includes(input.platform)||!input.title.trim()||input.title.length>160||!input.message.trim()||input.message.length>2000||/[\r\n]/.test(input.title))throw Error('Invalid premiere notice');
  const eventKey=input.eventKey||'manual:'+createHash('sha256').update(JSON.stringify([input.platform,input.title.trim(),input.message.trim()])).digest('hex');
  const audience=recipients(input.platform);
  const db=store(), id=randomUUID(), now=new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try{
    const existing=db.prepare('SELECT id FROM premiere_notices WHERE event_key=?').get(eventKey);
    if(existing){db.exec('COMMIT');return {id:String(existing.id),duplicate:true};}
    db.prepare('INSERT INTO premiere_notices(id,platform,title,message,created_at,actor,event_key) VALUES(?,?,?,?,?,?,?)').run(id,input.platform,input.title.trim(),input.message.trim(),now,input.actor,eventKey);
    const add=db.prepare('INSERT INTO premiere_deliveries(notice_id,email,updated_at) VALUES(?,?,?)');
    for(const email of audience.keys())add.run(id,email,now);
    db.exec('COMMIT');return {id,duplicate:false};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
export function adminPremiereOverview(){
  const db=store(), rows=platformRows(readPremiereSubscribers());
  const notices=db.prepare("SELECT n.id,n.platform,n.title,n.message,n.created_at,n.actor,COUNT(d.email) AS recipients, SUM(CASE WHEN d.email_state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN d.email_state='sent' THEN 1 ELSE 0 END) AS sent,SUM(CASE WHEN d.email_state IN ('uncertain','sending') THEN 1 ELSE 0 END) AS review,SUM(CASE WHEN d.email_state='unsubscribed' THEN 1 ELSE 0 END) AS unsubscribed,SUM(CASE WHEN d.read_at IS NOT NULL THEN 1 ELSE 0 END) AS read FROM premiere_notices n LEFT JOIN premiere_deliveries d ON n.id=d.notice_id GROUP BY n.id ORDER BY n.created_at DESC LIMIT 100").all();
  return { emailReady:premiereEmailReady(), counts:Object.fromEntries(platforms.map(p=>[p,recipients(p).size])), universal:new Set(rows.filter(r=>r.category==='all').map(r=>normalizeEmail(r.email))).size, subscribers:rows.slice(-100).reverse().map(r=>({email:normalizeEmail(r.email),category:r.category,subscribedAt:r.subscribedAt})),notices };
}
export function userPremiereInbox(email:string){
  const db=store();
  const items=db.prepare('SELECT n.id,n.platform,n.title,n.message,n.created_at,d.read_at FROM premiere_deliveries d JOIN premiere_notices n ON n.id=d.notice_id WHERE d.email=? ORDER BY n.created_at DESC LIMIT 100').all(normalizeEmail(email));
  return {scopes:userPremiereScopes(email),items,unread:Number(db.prepare('SELECT COUNT(*) AS total FROM premiere_deliveries WHERE email=? AND read_at IS NULL').get(normalizeEmail(email))?.total||0)};
}
export function markPremiereRead(email:string,id:string){
  return !!store().prepare('UPDATE premiere_deliveries SET read_at=COALESCE(read_at,?) WHERE notice_id=? AND email=?').run(new Date().toISOString(),id,normalizeEmail(email)).changes;
}
const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function sendPremiereBatch(id:string, limit=10){
  if(!premiereEmailReady())return {sent:0,review:0,skipped:0,providerUnavailable:true};
  const db=store(), notice=db.prepare('SELECT * FROM premiere_notices WHERE id=?').get(id) as unknown as Notice|undefined;
  if(!notice)throw Error('Notice not found');
  let sent=0,review=0,skipped=0;
  const rows=db.prepare("SELECT email FROM premiere_deliveries WHERE notice_id=? AND email_state='pending' ORDER BY email LIMIT ?").all(id,Math.max(1,Math.min(10,limit)));
  for(const row of rows){
    const email=String(row.email);
    // Recheck current consent before each send; never send to an unsubscribed address.
    const sub=recipients(notice.platform).get(email);
    if(!sub){skipped+=Number(db.prepare("UPDATE premiere_deliveries SET email_state='unsubscribed',updated_at=? WHERE notice_id=? AND email=? AND email_state='pending'").run(new Date().toISOString(),id,email).changes);continue;}
    if(!sub.token){review+=Number(db.prepare("UPDATE premiere_deliveries SET email_state='uncertain',updated_at=? WHERE notice_id=? AND email=? AND email_state='pending'").run(new Date().toISOString(),id,email).changes);continue;}
    const claim=db.prepare("UPDATE premiere_deliveries SET email_state='sending',updated_at=? WHERE notice_id=? AND email=? AND email_state='pending'").run(new Date().toISOString(),id,email);
    if(!claim.changes)continue;
    const link='https://sufipulse.com/release-premieres?category='+categoryUrls[notice.platform]+'#premieres-content';
    const unsubscribe='https://sufipulse.com/api/subscribe/unsubscribe?scope=premiere-platforms&email='+encodeURIComponent(email)+'&token='+encodeURIComponent(sub.token);
    try{
      await sendEmail({to:email,subject:labels[notice.platform]+' Premiere: '+notice.title,html:'<h2>'+escapeHtml(notice.title)+'</h2><p>'+escapeHtml(notice.message).replace(/\n/g,'<br>')+'</p><p><a href="'+escapeHtml(link)+'">Open Premiere Room</a></p><p><a href="https://sufipulse.com/user/premiere-alerts">Your dashboard</a> | <a href="'+escapeHtml(unsubscribe)+'">Unsubscribe from platform alerts</a></p>',text:notice.title+'\n\n'+notice.message+'\n\n'+link+'\nDashboard: https://sufipulse.com/user/premiere-alerts\nUnsubscribe from platform alerts: '+unsubscribe});
      db.prepare("UPDATE premiere_deliveries SET email_state='sent',updated_at=? WHERE notice_id=? AND email=?").run(new Date().toISOString(),id,email);sent++;
    }catch{
      // Provider outcome can be ambiguous. Never retry automatically and risk duplicate mail.
      db.prepare("UPDATE premiere_deliveries SET email_state='uncertain',updated_at=? WHERE notice_id=? AND email=?").run(new Date().toISOString(),id,email);review++;
    }
  }
  return {sent,review,skipped,providerUnavailable:false};
}
