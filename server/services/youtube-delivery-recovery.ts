import crypto from 'node:crypto';
export const CAPTION_TRACKS={
 ur:{file:'ur.srt',language:'ur',name:'SufiPulse Urdu (full video v1)'},
 en:{file:'en.srt',language:'en',name:'SufiPulse English (full video v1)'},
 'en-rom':{file:'en-rom.srt',language:'ur-Latn',name:'SufiPulse Roman Urdu (full video v1)'},
 'ur-deva':{file:'ur-deva.srt',language:'ur-Deva',name:'SufiPulse Urdu Devanagari (full video v1)'}
} as const;
export type CaptionCode=keyof typeof CAPTION_TRACKS;
export function canonicalCaption(s:string){
 const blocks=s.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
 return blocks.map((b,i)=>{
  const [idx,time,...lines]=b.split('\n');
  if(!/^\d+$/.test(idx.trim())||!/^\d{2,}:[0-5]\d:[0-5]\d,\d{3} --> \d{2,}:[0-5]\d:[0-5]\d,\d{3}$/.test(time?.trim()||'')||!lines.join('').trim())throw Error('CAPTION_READBACK_FORMAT_INVALID');
  return [i+1,time.trim(),lines.map(l=>l.trim()).join('\n').normalize('NFC')];
 });
}
export function captionContentHash(s:string){return crypto.createHash('sha256').update(JSON.stringify(canonicalCaption(s))).digest('hex');}
export function captionMatches(expected:string,remote:string){try{return captionContentHash(expected)===captionContentHash(remote);}catch{return false;}}
export function chooseCaption(items:any[],videoId:string,track:{language:string;name:string}){
 if(!Array.isArray(items))throw Error('CAPTION_INVENTORY_INVALID');
 const same=items.filter(i=>i?.snippet?.language===track.language&&[track.name,track.name.replace(' (full video v1)','')].includes(i.snippet.name));
 if(same.length>1)throw Error('CAPTION_DUPLICATE_REVIEW_REQUIRED');
 const item=same[0];
 if(!item)return null;
 if(item.snippet.name!==track.name||item.snippet.videoId!==videoId||typeof item.id!=='string'||!item.id||item.snippet.isDraft!==false||item.snippet.status==='failed')throw Error('CAPTION_TRACK_REVIEW_REQUIRED');
 return item;
}
export function providerFailure(status:number,body:any){
 const reason=String(body?.error?.errors?.[0]?.reason||'');
 if(status===401||['authError','invalidCredentials','insufficientPermissions'].includes(reason))return {code:'YOUTUBE_REAUTH_REQUIRED',message:'Reconnect the official YouTube channel, then resume the existing operation.'};
 if(['quotaExceeded','dailyLimitExceeded','dailyLimitExceededUnreg'].includes(reason))return {code:'YOUTUBE_QUOTA_EXHAUSTED',message:'YouTube API quota is exhausted. Resume after quota becomes available; do not create another upload.'};
 if(status===429||[500,502,503,504].includes(status)||['rateLimitExceeded','userRateLimitExceeded'].includes(reason))return {code:'YOUTUBE_TEMPORARY_FAILURE',message:'YouTube is temporarily unavailable. Resume after a pause; the existing operation is preserved.'};
 if(status===404||status===410)return {code:'YOUTUBE_RECONCILIATION_REQUIRED',message:'The remote resource or upload session is unavailable. Reconcile in YouTube Studio before creating anything new.'};
 return {code:'YOUTUBE_PROVIDER_REVIEW_REQUIRED',message:'YouTube rejected the request. Check the official channel and resume only after reconciliation.'};
}
