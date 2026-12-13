export function parseReferralReport(payload:any){
 const headers=payload?.columnHeaders;
 if(!Array.isArray(headers)||headers.map(h=>h.name).join(',')!=='insightTrafficSourceType,views,estimatedMinutesWatched'||!Array.isArray(payload.rows))throw Error('TRAFFIC_REPORT_UNAVAILABLE');
 const result=new Map<string,{views:number;watchMinutes:number}>();
 for(const row of payload.rows){
  if(!Array.isArray(row)||row.length!==3||typeof row[0]!=='string'||!Number.isSafeInteger(row[1])||row[1]<0||!Number.isFinite(row[2])||row[2]<0||result.has(row[0]))throw Error('TRAFFIC_REPORT_INVALID');
  result.set(row[0],{views:row[1],watchMinutes:row[2]});
 }
 return {shortsRelatedVideo:result.get('SHORTS_CONTENT_LINKS')??null,external:result.get('EXT_URL')??null,shortsFeed:result.get('SHORTS')??null,reportedSourceCount:result.size};
}