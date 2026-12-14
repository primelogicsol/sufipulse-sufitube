import 'server-only';
import {randomUUID} from 'node:crypto';
import {entityGetAll,entityAtomicMutation} from '@/lib/entity-storage-server';
import {sufiFMProgrammes} from '@/server/storage/sufi-fm-programmes';
import {canReview,canReviewAssignment,type RJProfile,type RJApplicationInput,type RJStatus,type RJAssignment} from '@/lib/rj-workflow';
const entity='radio_hosts';
const now=()=>new Date().toISOString();
const event=(action:string,actor:string)=>({action,actor,at:now()});
function find(rows:RJProfile[],id:string,revision:number){const p=rows.find(r=>r.id===id);if(!p||p.revision!==revision)throw Error('Record unavailable or changed; reload');return p;}
function update(p:RJProfile,action:string,actor:string){p.revision++;p.updatedAt=now();p.history.push(event(action,actor));return p;}
export const rjWorkflow={
 list:()=>entityGetAll<RJProfile>(entity),
 own:(userId:string)=>entityGetAll<RJProfile>(entity).find(p=>p.userId===userId)||null,
 apply(user:{id:string;email:string;full_name:string},input:RJApplicationInput){
 return entityAtomicMutation<RJProfile,RJProfile>(entity,rows=>{
 const p=rows.find(r=>r.userId===user.id);
 if(p){if(p.status!=='revision_requested')throw Error('Application already exists');Object.assign(p,input,{status:'pending_review'});return update(p,'resubmitted',user.id);}
 const id='radio_hosts_'+randomUUID(),time=now();const profile:RJProfile={...input,id,referenceId:'SP-RJ-'+time.slice(0,4)+'-'+id.slice(12,20).toUpperCase(),userId:user.id,full_name:user.full_name,email:user.email,status:'pending_review',revision:1,createdAt:time,updatedAt:time,history:[event('submitted',user.id)],assignments:[]};rows.push(profile);return profile;
 });},
 review(id:string,revision:number,status:RJStatus,feedback:string,actor:string){return entityAtomicMutation<RJProfile,RJProfile>(entity,rows=>{const p=find(rows,id,revision);if(!canReview(p.status,status))throw Error('Invalid status transition');if(['revision_requested','rejected','revoked'].includes(status)&&!feedback.trim())throw Error('Feedback required');p.status=status;p.feedback=feedback;return update(p,status,actor);});},
 assign(id:string,revision:number,programmeId:string,instructions:string,actor:string){return entityAtomicMutation<RJProfile,RJProfile>(entity,rows=>{
 const p=find(rows,id,revision);if(p.status!=='approved')throw Error('RJ approval required');
 const programme=sufiFMProgrammes.list().find(s=>s.id===programmeId&&s.status==='draft'&&Date.parse(s.request.startAt)>Date.now());if(!programme)throw Error('Active future programme draft required');
 if(rows.some(r=>r.assignments.some(a=>a.programmeId===programmeId&&a.status!=='cancelled')))throw Error('Programme already assigned');
 p.assignments.push({id:randomUUID(),programmeId,title:programme.request.title,startAt:programme.request.startAt,instructions,status:'assigned',updatedAt:now(),history:[event('assigned',actor)]});return update(p,'programme_assigned',actor);
 });},
 submit(userId:string,revision:number,assignmentId:string,script:string,recordingLink:string){return entityAtomicMutation<RJProfile,RJProfile>(entity,rows=>{
 const p=rows.find(r=>r.userId===userId);if(!p||p.status!=='approved'||p.revision!==revision)throw Error('Approved RJ record unavailable or changed');
 const a=p.assignments.find(a=>a.id===assignmentId);if(!a||!['assigned','revision_requested'].includes(a.status))throw Error('Assignment unavailable');
 if(!sufiFMProgrammes.list().some(s=>s.id===a.programmeId&&s.status==='draft'&&Date.parse(s.request.startAt)>Date.now()))throw Error('Programme no longer available');
 Object.assign(a,{script,recordingLink,status:'submitted',updatedAt:now()});a.history.push(event('submitted',userId));return update(p,'recording_submitted',userId);
 });},
 reviewAssignment(id:string,revision:number,assignmentId:string,status:RJAssignment['status'],feedback:string,actor:string){return entityAtomicMutation<RJProfile,RJProfile>(entity,rows=>{
 const p=find(rows,id,revision),a=p.assignments.find(a=>a.id===assignmentId);if(!a||!canReviewAssignment(a.status,status))throw Error('Invalid assignment transition');
 if(status!=='cancelled'&&p.status!=='approved')throw Error('RJ approval required');
 if(status==='accepted'&&!sufiFMProgrammes.list().some(s=>s.id===a.programmeId&&s.status==='draft'&&Date.parse(s.request.startAt)>Date.now()))throw Error('Programme no longer available');
 if(status==='revision_requested'&&!feedback.trim())throw Error('Feedback required');Object.assign(a,{status,feedback,updatedAt:now()});a.history.push(event(status,actor));return update(p,'assignment_'+status,actor);
 });}
};
