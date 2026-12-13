import assert from 'node:assert/strict';
import {loadEnvConfig} from '@next/env';
loadEnvConfig(process.cwd(),true);
async function main(){
 const {usersRepository}=await import('@/server/db/repositories/users');
 const {generateAccessToken}=await import('@/server/services/auth');
 const {checkIsAdmin}=await import('@/server/middleware/authenticate');
 const user=usersRepository.listAll().find(u=>checkIsAdmin(u)&&!u.is_blocked);assert.ok(user);
 const token=await generateAccessToken({id:user.id,email:user.email,role:user.role,assigned_roles:(user as any).assigned_roles});
 const url='http://localhost:3006/api/admin/pipeline/drafts/draft_1797038874746_09c69b73/youtube-upload';
 const bare=await fetch(url,{signal:AbortSignal.timeout(30000)});assert.equal(bare.status,401);
 const headers={Cookie:'access_token='+token,'Content-Type':'application/json'};
 const read=await fetch(url,{headers,signal:AbortSignal.timeout(30000)});assert.equal(read.status,200);
 const s=await read.json();assert.equal(s.state,'completed');assert.equal(s.videoId,'7m-o1VPTQAA');assert.equal(s.sourceIntegrity,'bound');assert.equal(s.captionProofCount,0);assert.equal(s.recoveryRequired,false);assert.ok(s.uploadAuthorized);
 assert.equal('url' in s,false);assert.equal('path' in s,false);
 console.log('PASS authenticated status, unauthorized 401, completed bound identity, legacy receipt distinction, no URL or local path leak');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
