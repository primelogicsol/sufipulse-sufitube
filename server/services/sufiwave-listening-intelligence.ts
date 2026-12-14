import 'server-only';
import { db } from '@/server/db/pool';
import type { WaveAdminSummary, WaveSummary, WaveDistributionSummary } from '@/lib/sufiwave-analytics-types';

// Qualified play: at least 30 seconds, or a complete short recording.
// No identity or raw IP is retained. Public geography suppresses small groups.
const qualified = '(listened_seconds >= 30 OR completed)';
const num = (v: unknown) => Number(v) || 0;
const round = (v: number, digits = 2) => Number(v.toFixed(digits));

async function getDistribution(admin: boolean): Promise<WaveDistributionSummary> {
  const unavailable: WaveDistributionSummary={status:'unavailable',deliveredDownloads:null,shareActions:null,sharedLinkVisits:null,downloadCountries:[],topDownloaded:[]};
  try {
    const {rows:[r]}=await db.query(`SELECT count(*) FILTER(WHERE event_type='download_delivered') AS downloads,
      count(*) FILTER(WHERE event_type IN ('share_copy','share_native')) AS shares,
      count(*) FILTER(WHERE event_type='shared_link_visit') AS visits FROM sufiwave_distribution_events`);
    const countries=await db.query(`SELECT country_code AS code,count(*) AS downloads FROM sufiwave_distribution_events
      WHERE event_type='download_delivered' AND country_code IS NOT NULL GROUP BY country_code
      HAVING count(*)>=5 ORDER BY downloads DESC LIMIT 250`);
    const tracks=admin?await db.query(`SELECT release_id,count(*) AS downloads FROM sufiwave_distribution_events
      WHERE event_type='download_delivered' GROUP BY release_id ORDER BY downloads DESC LIMIT 100`):{rows:[]};
    return {status:'ready',deliveredDownloads:num(r.downloads),shareActions:num(r.shares),sharedLinkVisits:num(r.visits),
      downloadCountries:countries.rows.map(x=>({code:String(x.code),downloads:num(x.downloads)})),
      topDownloaded:tracks.rows.map(x=>({releaseId:String(x.release_id),downloads:num(x.downloads)}))};
  }catch{return unavailable;}
}

export async function getWaveAnalytics(admin = false): Promise<WaveAdminSummary> {
  const measuredAt = new Date().toISOString();
  const distribution = await getDistribution(admin);
  const unavailable: WaveAdminSummary = {status:'unavailable', distribution, qualifiedPlays:null, listeningHours:null, averageListeningSeconds:null, completionRate:null, countriesReached:null, countries:[], firstMeasuredAt:null, measuredAt, sessions:null, tracks:[]};
  try {
    const { rows: [r] } = await db.query(`
      SELECT count(*) AS sessions, count(*) FILTER (WHERE ${qualified}) AS plays,
        coalesce(sum(listened_seconds) FILTER (WHERE ${qualified}), 0) AS seconds,
        count(*) FILTER (WHERE ${qualified} AND completed) AS completions,
        count(DISTINCT country_code) FILTER (WHERE ${qualified}) AS countries,
        min(started_at) FILTER (WHERE ${qualified}) AS first_measured
      FROM sufiwave_listening_sessions`);
    const plays = num(r.plays);
    if (!plays) return {...unavailable, status:'awaiting_data', qualifiedPlays:0, listeningHours:0, countriesReached:0, sessions:num(r.sessions)};
    const geography = await db.query(`
      SELECT country_code AS code, count(*) AS plays, sum(listened_seconds) AS seconds
      FROM sufiwave_listening_sessions WHERE ${qualified} AND country_code IS NOT NULL
      GROUP BY country_code HAVING count(*) >= 5 ORDER BY plays DESC, code ASC LIMIT 250`);
    const countries = geography.rows.map(c => ({code:String(c.code), plays:num(c.plays), hours:round(num(c.seconds)/3600), averageSeconds:round(num(c.seconds)/num(c.plays),1)}));
    const tracks = admin ? (await db.query(`
      SELECT release_id, count(*) AS plays, sum(listened_seconds) AS seconds
      FROM sufiwave_listening_sessions WHERE ${qualified}
      GROUP BY release_id ORDER BY plays DESC, release_id ASC LIMIT 100`)).rows.map(t => ({releaseId:String(t.release_id),plays:num(t.plays),hours:round(num(t.seconds)/3600)})) : [];
    return {status:'ready',distribution,qualifiedPlays:plays,listeningHours:round(num(r.seconds)/3600),averageListeningSeconds:round(num(r.seconds)/plays,1),completionRate:round(num(r.completions)*100/plays,1),countriesReached:admin?num(r.countries):countries.length,countries,firstMeasuredAt:r.first_measured?new Date(r.first_measured).toISOString():null,measuredAt,sessions:num(r.sessions),tracks};
  } catch {
    return unavailable;
  }
}
export function publicWaveAnalytics(report: WaveAdminSummary): WaveSummary {
  const {sessions, tracks, ...publicReport} = report;
  return publicReport;
}
