export type SufiWaveDistributionInput={
 sourceAssetId:string;streamingRequested:boolean;downloadRequested:boolean;sharingRequested:boolean;
 rightsStatus:'pending'|'reviewed'|'revoked';rightsEvidence:string;downloadEvidence:string;rightsConfirmed:boolean;rightsValidUntil?:string;
};
export type SufiWaveSourceProof={assetId:string;masterHash:string;timelineHash:string;sourceHash:string;sourceBytes:number;masterSeconds:number;sourceSeconds:number;minimumCorrelation:number;windows:number;lagSeconds:number;verifiedAt:string};
export type SufiWaveDistributionDraft=SufiWaveDistributionInput&{
 releaseId:string;revision:number;state:'draft'|'published';publishedAt?:string;worldwideConfirmed?:boolean;updatedAt:string;updatedBy:string;
 sourceEquivalence?:SufiWaveSourceProof;
 sourceProbe?:{assetId:string;verifiedAt:string;rangeSupported:true;permanentMediaBytes:0};
};
export const emptySufiWaveDraft=():SufiWaveDistributionInput=>({sourceAssetId:'',streamingRequested:false,downloadRequested:false,sharingRequested:false,rightsStatus:'pending',rightsEvidence:'',downloadEvidence:'',rightsConfirmed:false});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseSufiWaveAsset(value:unknown):string{
 if(typeof value!=='string'||value.length>400)throw Error('Enter a Suno song URL or asset ID.');
 const input=value.trim();if(!input)return '';
 if(uuid.test(input))return input.toLowerCase();
 try{const u=new URL(input);const match=/^\/song\/([0-9a-f-]{36})\/?$/i.exec(u.pathname);if(u.protocol==='https:'&&['suno.com','www.suno.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port&&match&&uuid.test(match[1]))return match[1].toLowerCase();}catch{}
 throw Error('Enter a valid Suno song URL or asset ID.');
}
export function validateSufiWaveDistribution(input:unknown):SufiWaveDistributionInput{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid distribution draft.');
 const v=input as Record<string,unknown>;
 const sourceAssetId=parseSufiWaveAsset(v.sourceAssetId);
 for(const k of ['streamingRequested','downloadRequested','sharingRequested','rightsConfirmed'])if(typeof v[k]!=='boolean')throw Error('Invalid permission setting.');
 if(!['pending','reviewed','revoked'].includes(String(v.rightsStatus)))throw Error('Invalid rights status.');
 const evidence=(x:unknown)=>{if(typeof x!=='string'||x.length>1000)throw Error('Evidence reference must be 1000 characters or fewer.');return x.trim();};
 const rightsEvidence=evidence(v.rightsEvidence),downloadEvidence=evidence(v.downloadEvidence);
 if(v.downloadRequested&&!v.streamingRequested)throw Error('Request streaming before download distribution.');
 if(v.rightsStatus==='reviewed'&&(!sourceAssetId||!rightsEvidence||!v.rightsConfirmed))throw Error('Reviewed rights require a source, documentary reference and explicit confirmation.');
 if(v.rightsStatus==='reviewed'&&v.downloadRequested&&!downloadEvidence)throw Error('Download permission requires its own evidence reference.');
 return {sourceAssetId,streamingRequested:v.streamingRequested===true,downloadRequested:v.downloadRequested===true,sharingRequested:v.sharingRequested===true,rightsStatus:v.rightsStatus as SufiWaveDistributionInput['rightsStatus'],rightsEvidence,downloadEvidence,rightsValidUntil:typeof v.rightsValidUntil==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v.rightsValidUntil)?v.rightsValidUntil:undefined,rightsConfirmed:v.rightsStatus==='reviewed'&&v.rightsConfirmed===true};
}

export function distributionRightsReady(r:SufiWaveDistributionDraft,now=Date.now()){
 const until=Date.parse((r.rightsValidUntil||'')+'T23:59:59.999Z');
 return r.rightsStatus==='reviewed'&&r.rightsConfirmed===true&&!!r.rightsEvidence.trim()&&r.streamingRequested===true&&(!r.downloadRequested||!!r.downloadEvidence.trim())&&Number.isFinite(until)&&new Date(until).toISOString().slice(0,10)===r.rightsValidUntil&&until>=now&&r.worldwideConfirmed===true;
}
export function distributionIsPublic(r:SufiWaveDistributionDraft|null,now=Date.now()):r is SufiWaveDistributionDraft{
 return !!r&&r.state==='published'&&Number.isFinite(Date.parse(r.publishedAt||''))&&Date.parse(r.publishedAt!)<=now&&distributionRightsReady(r,now)&&!!r.sourceEquivalence&&r.sourceEquivalence.assetId===r.sourceAssetId;
}
