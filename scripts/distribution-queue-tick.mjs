/** Single scheduler invocation. No posting. Dry-run unless --apply explicitly provided. */
const origin=process.env.SUFIPULSE_DISTRIBUTION_ORIGIN||'http://127.0.0.1:3006';
const url=new URL('/api/internal/distribution-queue',origin);
if(url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('HTTPS or loopback required');
const token=process.env.SUFIPULSE_DISTRIBUTION_WORKER_TOKEN||'';
if(token.length<32)throw Error('Worker token is not configured');
if(process.argv.includes('--apply'))url.searchParams.set('apply','true');
const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(120000)});
const result=await r.json();console.log(JSON.stringify(result));
if(!r.ok||!result.ok)process.exitCode=1;