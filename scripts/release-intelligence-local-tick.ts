/** Local Windows scheduler entry point. Read-only provider queries; explicit apply only. */
import {loadEnvConfig} from '@next/env';
loadEnvConfig(process.cwd(),true);
async function main(){
 const {readReleaseIntelligence,refreshReleaseIntelligence}=await import('../server/services/unified-release-intelligence');
 const apply=process.argv.includes('--apply');
 if(apply&&process.env.SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED!=='true')throw Error('ANALYTICS_WRITES_DISABLED');
 const before=await readReleaseIntelligence();
 if(before.observedAt&&Date.now()-Date.parse(before.observedAt)<22*3600000){
  console.log(JSON.stringify({ok:true,skipped:'DAILY_INTERVAL_NOT_ELAPSED',lastObserved:before.observedAt}));return;
 }
 const result=await refreshReleaseIntelligence(apply);
 console.log(JSON.stringify({ok:true,...result}));
}
main().catch(e=>{const code=e instanceof Error&&/^[A-Z0-9_]{1,100}$/.test(e.message)?e.message:'ANALYTICS_TICK_FAILED';console.error(JSON.stringify({ok:false,code}));process.exitCode=1;});