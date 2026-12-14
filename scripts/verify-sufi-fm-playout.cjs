// Repeatable local Sufi FM verification. No real source, credential or registry mutation.
const fs=require('fs'),ts=require('typescript'),assert=require('node:assert/strict'),os=require('os'),path=require('path'),{spawnSync}=require('child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sufifm-qa-'));
const checks=[],metrics={};
function load(f,o={}){const js=ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;const m={exports:{}};new Function('require','module','exports',js)(n=>Object.hasOwn(o,n)?o[n]:require(n),m,m.exports);return m.exports;}
async function test(name,fn){try{await fn();checks.push({name,result:'pass'});console.log('PASS '+name)}catch(e){checks.push({name,result:'fail',error:String(e.message)});console.error('FAIL '+name+': '+e.message);}}
function tool(cmd,args,input){const r=spawnSync(cmd,args,{input,maxBuffer:16*1024*1024,timeout:15000,windowsHide:true});assert.equal(r.status,0,String(r.stderr));return r;}
const iso=t=>new Date(t).toISOString();
(async()=>{try{
const l=load('lib/sufi-fm-playout.ts'),rights=load('lib/sufi-fm-rights.ts'),store=load('server/storage/sufi-fm-broadcast-control.ts',{'server-only':{},'@/lib/server-data-dir':{DATA_DIR:dir},'@/lib/sufi-fm-playout':l}).broadcastControl;
let p,c,auth=true,revoked=false,mode='normal',calls=[];
const wav=(hz,duration)=>tool('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency='+hz+':duration='+duration,'-f','wav','pipe:1']).stdout;
const tones={a:wav(440,4),b:wav(660,4)},short=wav(440,0.2);
function plan(start){return {id:'qa',status:'draft',request:{title:'Synthetic QA',startAt:iso(start),minutes:5,territory:'WORLDWIDE',releaseIds:['a','b']},slots:['a','b'].map((id,i)=>({releaseId:id,title:id,startAt:iso(start+i*4000),endAt:iso(start+(i+1)*4000),fingerprint:id,rightsRevision:1})),gapMs:292000,excluded:[]};}
const svc=load('server/services/sufi-fm-playout.ts',{'server-only':{},'@/server/storage/sufi-fm-broadcast-control':{broadcastControl:store},'@/server/storage/sufi-fm-programmes':{sufiFMProgrammes:{list:()=>[p]}},'@/server/services/sufi-fm-rights':{getRadioRightsContext:async id=>({record:{...rights.emptyRadioRights(),status:revoked?'revoked':'cleared',scope:'worldwide',compositionRef:'synthetic',recordingRef:'synthetic',providerRef:'synthetic',validFrom:'2020-01-01',validUntil:'2099-01-01',revision:1,assetFingerprint:id},fingerprint:id,sourceAssetId:id,durationSeconds:4,releaseEligible:true})},'@/lib/sufi-fm-rights':rights,'@/lib/sufi-fm-playout':l,'@/server/integrations/private-audio-stream':{fetchConfiguredPrivateAudioStream:async id=>{calls.push(id);return mode==='failure'?new Response(null,{status:503}):new Response(mode==='short'?short:tones[id])}},'@/server/integrations/private-audio-connection-resolver':{isPrivateAudioStreamConfigured:()=>true}});
function arm(){p=plan(Date.now()-20);c=store.change(store.read().revision,'private_armed',p.id,'qa');auth=true;revoked=false;mode='normal';calls=[];}
function reader(signal=new AbortController().signal){const lease=svc.acquireSession();assert.ok(lease);return svc.privatePlayout(c,signal,lease,async()=>auth).getReader();}
async function drain(r){const chunks=[];for(;;){const q=await r.read();if(q.done)return Buffer.concat(chunks);chunks.push(Buffer.from(q.value));}}
async function interrupted(r){const t=Date.now();try{await drain(r);}catch{}assert.ok(Date.now()-t<3000,'Interruption took too long');const lease=svc.acquireSession();assert.ok(lease,'Session lease not released');svc.releaseSession(lease);return Date.now()-t;}
await test('default control stopped',()=>assert.equal(store.read().mode,'stopped'));
await test('FFmpeg available',async()=>assert.ok(await svc.ffmpegAvailable()));
await test('valid schedule and gap boundary',()=>{p=plan(Date.now());assert.equal(l.validateTimeline(p).playableEnd-Date.parse(p.request.startAt),8000);assert.equal(l.slotAt(p,Date.parse(p.request.startAt)+8000),null);});
await test('noncontiguous timeline denied',()=>assert.throws(()=>l.validateTimeline({...p,slots:[p.slots[1]]})));
await test('lease isolation and stale release',()=>{const a=svc.acquireSession();assert.ok(a);assert.equal(svc.acquireSession(),null);svc.releaseSession(a);const b=svc.acquireSession();assert.ok(b);svc.releaseSession(a);assert.equal(svc.acquireSession(),null);svc.releaseSession(b);});
await test('two-track paced stream and audio format',async()=>{arm();const t=Date.now();const data=await drain(reader());metrics.streamWallMs=Date.now()-t;metrics.streamBytes=data.length;assert.deepEqual(calls,['a','b']);assert.ok(metrics.streamWallMs>=6500&&metrics.streamWallMs<=12000);assert.ok(data.length>110000);
const probe=JSON.parse(tool('ffprobe',['-v','error','-f','mp3','-show_streams','-of','json','pipe:0'],data).stdout);const a=probe.streams[0];metrics.codec=a.codec_name;metrics.sampleRate=Number(a.sample_rate);metrics.channels=a.channels;metrics.bitRate=Number(a.bit_rate);assert.equal(metrics.codec,'mp3');assert.equal(metrics.sampleRate,44100);assert.equal(metrics.channels,2);assert.equal(metrics.bitRate,128000);tool('ffmpeg',['-v','error','-f','mp3','-i','pipe:0','-f','null','-'],data);
const loud=tool('ffmpeg',['-hide_banner','-f','mp3','-i','pipe:0','-af','ebur128=peak=true','-f','null','-'],data).stderr.toString();const integrated=[...loud.matchAll(/I:\s*(-?[\d.]+)\s*LUFS/g)].pop();const peak=[...loud.matchAll(/Peak:\s*(-?[\d.]+)\s*dBFS/g)].pop();metrics.syntheticIntegratedLUFS=integrated?Number(integrated[1]):null;metrics.syntheticTruePeakDbfs=peak?Number(peak[1]):null;});
await test('emergency stop releases session',async()=>{arm();const r=reader();assert.equal((await r.read()).done,false);store.change(c.revision,'stopped',null,'qa');metrics.stopMs=await interrupted(r);});
await test('administrator access withdrawal stops stream',async()=>{arm();const r=reader();assert.equal((await r.read()).done,false);auth=false;metrics.authWithdrawalMs=await interrupted(r);});
await test('rights revocation stops active stream',async()=>{arm();const r=reader();assert.equal((await r.read()).done,false);revoked=true;metrics.rightsRevocationMs=await interrupted(r);});
await test('client disconnect releases session',async()=>{arm();const a=new AbortController(),r=reader(a.signal);assert.equal((await r.read()).done,false);a.abort();await interrupted(r);});
await test('unavailable source fails closed',async()=>{arm();mode='failure';await assert.rejects(()=>drain(reader()));});
await test('truncated audio rejected',async()=>{arm();mode='short';await assert.rejects(()=>drain(reader()));});
await test('cancelled programme blocks stream',async()=>{arm();p.status='cancelled';await assert.rejects(()=>drain(reader()));});
await test('corrupt control registry fails closed',()=>{fs.writeFileSync(path.join(dir,'sufi-fm-broadcast-control.json'),'{bad');assert.throws(()=>store.read());});
}finally{fs.rmSync(dir,{recursive:true,force:true});}
const result={scope:'isolated synthetic audio; not production certification',testedAt:new Date().toISOString(),checks,metrics,passed:checks.filter(x=>x.result==='pass').length,total:checks.length};
console.log('QA_RESULT '+JSON.stringify(result));if(checks.some(x=>x.result==='fail'))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
