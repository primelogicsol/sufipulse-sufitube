import assert from 'node:assert/strict';
import {loadEnvConfig} from '@next/env';
loadEnvConfig(process.cwd(),true);
async function main(){
 const {usersRepository}=await import('@/server/db/repositories/users');
 const {generateAccessToken}=await import('@/server/services/auth');
 const {checkIsAdmin}=await import('@/server/middleware/authenticate');
 const user=usersRepository.listAll().find(u=>checkIsAdmin(u)&&!u.is_blocked);assert.ok(user);
 const token=await generateAccessToken({id:user.id,email:user.email,role:user.role,assigned_roles:(user as any).assigned_roles});
 const url='http://localhost:3006/api/admin/pipeline/drafts/draft_1797038874746_09c69b73/recovery';
 const bare=await fetch(url,{signal:AbortSignal.timeout(30000)});assert.equal(bare.status,401);
 const headers={Cookie:'access_token='+token,'Content-Type':'application/json'};
 const read=await fetch(url,{headers,signal:AbortSignal.timeout(30000)});assert.equal(read.status,200);
 const plan=await read.json();assert.equal(plan.code,'EDITORIAL_OR_RELEASE_HOLD');assert.equal(plan.retry,false);
 const post=await fetch(url,{method:'POST',headers,body:JSON.stringify({revision:plan.revision,confirm:true}),signal:AbortSignal.timeout(30000)});assert.equal(post.status,409);
 const after=await fetch(url,{headers,signal:AbortSignal.timeout(30000)});assert.equal((await after.json()).revision,plan.revision);
 console.log('PASS live HTTP recovery auth, protected release assessment, forbidden retry and revision preservation');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
