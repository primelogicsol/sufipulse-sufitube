/** One invocation; dry-run by default. No posting or remote account changes. */
const origin=process.env.SUFIPULSE_DISTRIBUTION_ORIGIN||'http://127.0.0.1:3006';
const url=new URL('/api/internal/release-intelligence',origin);
if(url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('HTTPS or loopback required');
const token=process.env.SUFIPULSE_DISTRIBUTION_WORKER_TOKEN||'';
if(token.length<32)throw Error('Worker token is not configured');
if(process.argv.includes('--apply'))url.searchParams.set('apply','true');
const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(120000)});
console.log(JSON.stringify(await r.json()));if(!r.ok)process.exitCode=1;