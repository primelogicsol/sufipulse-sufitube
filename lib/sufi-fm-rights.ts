export const RADIO_RIGHTS_STATUSES = ['unreviewed','under_review','cleared','denied','revoked'] as const;
export type RadioRightsStatus = typeof RADIO_RIGHTS_STATUSES[number];
export type RadioRightsInput = {
 status: RadioRightsStatus;
 scope: 'none' | 'worldwide' | 'territorial';
 territories: string[];
 compositionRef: string;
 recordingRef: string;
 providerRef: string;
 validFrom: string;
 validUntil: string;
 notes: string;
};
export type RadioRightsRecord = RadioRightsInput & {
 revision: number; reviewedBy: string; reviewedAt: string; assetFingerprint: string | null;
};
export const emptyRadioRights = (): RadioRightsInput => ({
 status:'unreviewed',scope:'none',territories:[],compositionRef:'',recordingRef:'',providerRef:'',validFrom:'',validUntil:'',notes:''
});
const dateValid = (s:string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
export function validateRadioRights(value:unknown): RadioRightsInput {
 if(!value||typeof value!=='object')throw Error('Invalid rights record');
 const v=value as Record<string,unknown>;
 if(!RADIO_RIGHTS_STATUSES.includes(v.status as RadioRightsStatus))throw Error('Invalid review status');
 if(!['none','worldwide','territorial'].includes(String(v.scope)))throw Error('Invalid territory scope');
 const str=(k:string,max:number)=>{if(typeof v[k]!=='string'||(v[k] as string).length>max)throw Error('Invalid '+k);return (v[k] as string).trim();};
 if(!Array.isArray(v.territories)||v.territories.length>249||v.territories.some(t=>typeof t!=='string'||!/^([A-Z]{2})$/.test(t)))throw Error('Use uppercase two-letter territory codes');
 const r:RadioRightsInput={status:v.status as RadioRightsStatus,scope:v.scope as RadioRightsInput['scope'],territories:[...new Set(v.territories as string[])].sort(),compositionRef:str('compositionRef',300),recordingRef:str('recordingRef',300),providerRef:str('providerRef',300),validFrom:str('validFrom',10),validUntil:str('validUntil',10),notes:str('notes',2000)};
 if(r.scope==='territorial'&&!r.territories.length)throw Error('Territorial clearance requires territory codes');
 if(r.scope!=='territorial'&&r.territories.length)throw Error('Territory codes apply only to territorial scope');
 if((r.validFrom&&!dateValid(r.validFrom))||(r.validUntil&&!dateValid(r.validUntil))||(r.validFrom&&r.validUntil&&r.validUntil<r.validFrom))throw Error('Invalid validity period');
 if(r.status==='cleared'&&(!r.compositionRef||!r.recordingRef||!r.providerRef||r.scope==='none'||!r.validFrom||!r.validUntil))throw Error('Clearance requires composition, recording and source authorization evidence, territory and validity dates');
 return r;
}
export function evaluateRadioEligibility(record:RadioRightsRecord|null, assetFingerprint:string|null, releaseEligible:boolean, country?:string, now=new Date()) {
 const reasons:string[]=[];
 if(!releaseEligible)reasons.push('Canonical release is not published and public');
 if(!assetFingerprint)reasons.push('No compatible verified audio source is linked');
 if(!record||record.status!=='cleared')reasons.push('Radio rights are not cleared');
 else {
  try{validateRadioRights(record);}catch{reasons.push('Incomplete or invalid rights evidence');}
  if(!record.assetFingerprint||record.assetFingerprint!==assetFingerprint)reasons.push('Audio asset changed or is not bound to clearance');
  const today=now.toISOString().slice(0,10);
  if(today<record.validFrom||today>record.validUntil)reasons.push('Clearance is outside its validity period');
  if(record.scope!=='worldwide'&&(record.scope!=='territorial'||!country||!record.territories.includes(country)))reasons.push('No clearance for requested territory');
 }
 return {eligible:reasons.length===0,reasons};
}
