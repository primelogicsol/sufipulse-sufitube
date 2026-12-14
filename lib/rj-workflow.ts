import {z} from 'zod';
const text=(max:number)=>z.string().trim().min(1).max(max);
const link=z.string().trim().max(1000).url().refine(v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}},'Use an HTTPS link without credentials');
export const rjApplicationSchema=z.object({performance_name:text(100),country:text(100),city:text(100),languages:text(250),experience:text(2000),programme_interests:text(1000),availability:text(500),sample_link:link,accept_framework:z.literal(true)});
export type RJApplicationInput=z.infer<typeof rjApplicationSchema>;
export const rjStatuses=['pending_review','under_review','revision_requested','approved','rejected','revoked'] as const;
export type RJStatus=typeof rjStatuses[number];
export const rjTransitions:Record<RJStatus,RJStatus[]>={pending_review:['under_review','revision_requested','rejected'],under_review:['revision_requested','approved','rejected'],revision_requested:['rejected'],approved:['revoked'],rejected:[],revoked:[]};
export type RJAssignment={id:string;programmeId:string;title:string;startAt:string;instructions:string;status:'assigned'|'submitted'|'revision_requested'|'accepted'|'cancelled';script?:string;recordingLink?:string;feedback?:string;updatedAt:string;history:{action:string;actor:string;at:string}[]};
export type RJProfile=RJApplicationInput&{id:string;referenceId:string;userId:string;full_name:string;email:string;status:RJStatus;revision:number;createdAt:string;updatedAt:string;feedback?:string;history:{action:string;actor:string;at:string}[];assignments:RJAssignment[]};
export const reviewSchema=z.object({id:text(100),revision:z.number().int().positive(),status:z.enum(rjStatuses),feedback:z.string().trim().max(2000)});
export const assignmentSchema=z.object({id:text(100),revision:z.number().int().positive(),programmeId:text(100),instructions:text(4000)});
export const submissionSchema=z.object({assignmentId:text(100),revision:z.number().int().positive(),script:text(20000),recordingLink:link});
export const assignmentReviewSchema=z.object({id:text(100),revision:z.number().int().positive(),assignmentId:text(100),status:z.enum(['revision_requested','accepted','cancelled']),feedback:z.string().trim().max(2000)});
export function canReview(from:RJStatus,to:RJStatus){return rjTransitions[from]?.includes(to)===true;}
export function canReviewAssignment(from:RJAssignment['status'],to:RJAssignment['status']){return (from==='submitted'&&(to==='accepted'||to==='revision_requested'||to==='cancelled'))||(['assigned','revision_requested','accepted'].includes(from)&&to==='cancelled');}
