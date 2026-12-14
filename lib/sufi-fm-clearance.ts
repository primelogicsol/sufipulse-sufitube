import {z} from 'zod';
export const clearanceRequirements=[
 {id:'operator',title:'Legal operator and service classification',description:'Identify the responsible legal entity, commercial/noncommercial status and noninteractive service model.'},
 {id:'composition',title:'Musical composition permissions',description:'Document the applicable repertoire, direct grants or performing-rights licences.'},
 {id:'recording',title:'Sound recording and ephemeral-copy permissions',description:'Document direct grants or eligibility and compliance with the applicable statutory route.'},
 {id:'provider',title:'Production-source terms and contributor rights',description:'Confirm source-provider terms, contributor agreements and actual audio delivery permissions.'},
 {id:'programming',title:'Programming and statutory restrictions',description:'Review applicable noninteractive rules, repeat limits, metadata and advance-announcement restrictions.'},
 {id:'reporting',title:'Royalty reporting and payment obligations',description:'Document applicable notices, reporting, payment arrangements, recordkeeping and due dates.'},
 {id:'regulatory',title:'Regulatory and privacy review',description:'Confirm internet-only scope, applicable local obligations, privacy and any required approvals.'},
 {id:'territory',title:'Territorial scope and enforcement',description:'Document the licensed geography and evidence that delivery can enforce the scope.'}
] as const;
export const requirementIds=clearanceRequirements.map(r=>r.id);
export type RequirementId=typeof clearanceRequirements[number]['id'];
export const clearanceStatuses=['pending','under_review','documented','revoked'] as const;
const date=z.string().refine(v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v,'Invalid date');
export const clearanceInput=z.object({territory:z.string().regex(/^[A-Z]{2}$/),requirement:z.enum(['operator','composition','recording','provider','programming','reporting','regulatory','territory']),status:z.enum(clearanceStatuses),basis:z.string().trim().max(1500),evidenceRef:z.string().trim().max(500),reviewBy:z.union([z.literal(''),date]),expectedRevision:z.number().int().nonnegative(),confirmReview:z.boolean()}).strict().superRefine((v,c)=>{if(v.status==='documented'&&(!v.basis||!v.evidenceRef||!v.reviewBy||!v.confirmReview))c.addIssue({code:'custom',message:'Documented status requires basis, evidence, review date and explicit confirmation'});if(v.status==='revoked'&&!v.basis)c.addIssue({code:'custom',message:'Revocation reason required'});});
export type ClearanceInput=z.infer<typeof clearanceInput>;
export type ClearanceRecord=Omit<ClearanceInput,'expectedRevision'|'confirmReview'>&{revision:number;reviewer:string;reviewedAt:string};
export function effectiveClearance(r:ClearanceRecord|undefined,today=new Date().toISOString().slice(0,10)){if(!r)return 'pending';if(r.status==='documented'&&(!r.basis||!r.evidenceRef||!r.reviewBy||r.reviewBy<today))return 'expired';return r.status;}
export function summarizeClearance(records:ClearanceRecord[],territory:string,today=new Date().toISOString().slice(0,10)){
 const requirements=clearanceRequirements.map(q=>{const record=records.find(r=>r.territory===territory&&r.requirement===q.id);return {...q,record:record||null,effectiveStatus:effectiveClearance(record,today)};});
 return {territory,requirements,documented:requirements.filter(r=>r.effectiveStatus==='documented').length,total:requirements.length,evidenceComplete:requirements.every(r=>r.effectiveStatus==='documented'),publicBroadcastEnabled:false as const};
}
