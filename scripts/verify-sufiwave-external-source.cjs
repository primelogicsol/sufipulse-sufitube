const fs=require('fs'),ts=require('typescript'),path=require('path'),crypto=require('crypto'),{spawnSync}=require('child_process');
require('@next/env').loadEnvConfig(process.cwd(),true,{info(){},warn(){},error(){}});
const modules=new Map();
function load(f){f=path.resolve(f);if(modules.has(f))return modules.get(f).exports;const m={exports:{}};modules.set(f,m);new Function('require','module','exports',ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(n=>{if(n==='server-only')return {};if(n.startsWith('@/')||n.startsWith('.')){const p=n.startsWith('@/')?path.resolve(n.slice(2)):path.resolve(path.dirname(f),n);if(fs.existsSync(p+'.ts'))return load(p+'.ts');if(fs.existsSync(p)&&fs.statSync(p).isFile())return load(p);}return require(n)},m,m.exports);return m.exports;}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),sr=8000;
function decode(bytes){const r=spawnSync(process.env.SUFI_FM_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','pipe','-i','pipe:0','-map','0:a:0','-ac','1','-ar',String(sr),'-f','f32le','pipe:1'],{input:bytes,maxBuffer:40*1024*1024,timeout:60000,windowsHide:true});if(r.status!==0)throw Error('Decode failed');return new Float32Array(r.stdout.buffer,r.stdout.byteOffset,r.stdout.length/4);}
function corr(a,b,start,end,lag,step){let aa=0,bb=0,ab=0,n=0;for(let i=start;i<end;i+=step){const j=i+lag;if(j<0||j>=b.length)continue;const x=a[i],y=b[j];aa+=x*x;bb+=y*y;ab+=x*y;n++;}return {c:aa>0&&bb>0?ab/Math.sqrt(aa*bb):0,rms:Math.sqrt(aa/Math.max(n,1))};}
(async()=>{const external=load('server/services/sufiwave-external-media.ts'),registry=load('server/storage/private-production-source-storage.ts').privateProductionSourceStorage,lib=load('lib/sufiwave-distribution.ts');const ids=process.argv.slice(2).filter(x=>x!=='--record');if(!ids.length)throw Error('Explicit draft IDs required');let failed=0;
for(const id of ids){try{
if(!/^draft_\d+_[a-f0-9]+$/.test(id))throw Error('Invalid draft ID');
const file='.data/pipeline-drafts/'+id+'/draft.json',before=fs.readFileSync(file,'utf8'),d=JSON.parse(before),releaseId='studio_'+id;
const cms=JSON.parse(fs.readFileSync('.data/cms-releases.json','utf8')).find(r=>r.id===releaseId);
if(!cms||cms.status!=='published'||cms.visibility!=='public'||cms.studioProduction?.draftId!==id||d.downstreamStatus?.approvalStatus!=='approved_for_publishing'||d.downstreamStatus?.cmsReleaseId!==releaseId||d.masterTimeline?.alignedToMasterSha256!==d.masterAudio?.sha256)throw Error('Approved master/timeline required');
const existing=registry.getSufiWaveDraft(releaseId),assets=[...new Set(Object.values(d.variants).map(v=>v.sourceAssetId).filter(Boolean))],asset=existing?.sourceAssetId||(assets.length===1?assets[0]:'');
if(!asset||lib.parseSufiWaveAsset(asset)!==asset||!assets.includes(asset))throw Error('No unique registered source');
const local=fs.realpathSync(d.masterAudio.filePath),root=fs.realpathSync(path.dirname(file)),relative=path.relative(root,local);
if(relative.startsWith('..')||path.isAbsolute(relative)||!fs.statSync(local).isFile()||fs.statSync(local).size>100*1024*1024)throw Error('Unsafe master');
const master=fs.readFileSync(local);if(hash(master)!==d.masterAudio.sha256)throw Error('Master checksum changed');
const {bytes}=await external.readExternalAudio(asset,AbortSignal.timeout(60000));const a=decode(master),b=decode(bytes);
const start=Math.min(Math.floor(sr*15),Math.floor(a.length/4)),end=Math.min(a.length,start+sr*12);let best={c:-1,lag:0};
for(let lag=-sr*2;lag<=sr*2;lag+=8){const {c}=corr(a,b,start,end,lag,16);if(c>best.c)best={c,lag};}const center=best.lag;for(let lag=center-12;lag<=center+12;lag++){const {c}=corr(a,b,start,end,lag,4);if(c>best.c)best={c,lag};}
const windows=[];for(let i=0;i<a.length;i+=sr*5){const x=corr(a,b,i,Math.min(a.length,i+sr*5),best.lag,2);if(x.rms>.0005)windows.push(x.c);}
const proof={assetId:asset,masterHash:hash(master),timelineHash:hash(JSON.stringify(d.masterTimeline)),sourceHash:hash(bytes),sourceBytes:bytes.length,masterSeconds:a.length/sr,sourceSeconds:b.length/sr,minimumCorrelation:Math.min(...windows),windows:windows.length,lagSeconds:best.lag/sr,verifiedAt:new Date().toISOString()};
if(windows.length<Math.ceil(a.length/(sr*5))*.9||proof.minimumCorrelation<.999||Math.abs(proof.lagSeconds)>.01||Math.abs(proof.masterSeconds-proof.sourceSeconds)>.05||Math.abs(proof.masterSeconds-d.masterAudio.durationSeconds)>.05)throw Error('SOURCE_MASTER_MISMATCH');
if(fs.readFileSync(file,'utf8')!==before)throw Error('Studio metadata changed');
if(process.argv.includes('--record')){const current=registry.getSufiWaveDraft(releaseId);if((current?.revision||0)!==(existing?.revision||0))throw Error('Distribution draft changed');const record={...(existing||lib.emptySufiWaveDraft()),releaseId,sourceAssetId:asset,state:'draft',revision:(existing?.revision||0)+1,updatedAt:new Date().toISOString(),updatedBy:'offline-source-verification',sourceEquivalence:proof};if(!registry.saveSufiWaveDraft(releaseId,record,existing?.revision||0))throw Error('Proof record conflict');}
console.log(JSON.stringify({title:d.title,masterSeconds:proof.masterSeconds,sourceSeconds:proof.sourceSeconds,minimumCorrelation:proof.minimumCorrelation,windows:proof.windows,lagSeconds:proof.lagSeconds,recorded:process.argv.includes('--record')}));
}catch(e){failed++;console.log('FAIL '+id+' '+String(e.message).replace(/https?:\/\/\S+/g,'[redacted]').slice(0,150));}}
if(failed)process.exitCode=1;
})().catch(e=>{console.log(e.name);process.exitCode=1});
