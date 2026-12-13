import {loadEnvConfig} from '@next/env';
loadEnvConfig(process.cwd(),true);
async function main(){
 if(process.argv.includes('--apply'))throw Error('COORDINATOR_LIVE_EXECUTION_NOT_CERTIFIED');
 const {coordinatorDryRun}=await import('../server/services/distribution-coordinator');
 console.log(JSON.stringify(await coordinatorDryRun(),null,2));
}
main().catch(e=>{console.error(e instanceof Error?e.message:'COORDINATOR_FAILED');process.exitCode=1});