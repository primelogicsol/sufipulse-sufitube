import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isGkslriPoet } from './gkslri-poets';

const nonempty=z.string().trim().min(1);
const slug=z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const sourceSchema=z.object({title:nonempty,url:z.string().url().refine(x=>/^https?:\/\//i.test(x)),locator:nonempty,rights:nonempty});
export const poemSchema=z.object({
 id:nonempty,slug,poetSlug:slug,title:nonempty,originalText:nonempty,originalLanguage:nonempty,
 urdu:nonempty.refine(s=>/\p{Script=Arabic}/u.test(s)&&!/\uFFFD|\?{2,}/u.test(s), 'Urdu must contain intact Arabic-script text without encoding corruption'),english:nonempty,romanUrdu:nonempty,commentary:nonempty,
 themes:z.array(nonempty).default([]),sources:z.array(sourceSchema).min(1),
 status:z.enum(['draft','review','published']),rightsCleared:z.boolean(),authenticated:z.boolean(),
 editorialApproval:z.boolean(),editor:nonempty,translationCredit:nonempty,commentaryCredit:nonempty
});
export type CorpusPoem=z.infer<typeof poemSchema>;
export function getGkslriPoets(): any[] {
 try { const data=JSON.parse(fs.readFileSync(path.join(process.cwd(),'.data','knowledge-registry.json'),'utf8')); return Array.isArray(data)?data.filter(isGkslriPoet):[]; } catch {return [];}
}
export function selectPublishedPoems(raw:unknown, poetSlugs:Set<string>):CorpusPoem[] {
 if(!Array.isArray(raw))return [];
 const parsed=raw.map(x=>poemSchema.safeParse(x)).flatMap(x=>x.success?[x.data]:[]);
 const ids=new Map<string,number>(),keys=new Map<string,number>(),texts=new Map<string,number>();
 const key=(p:CorpusPoem)=>p.poetSlug+'/'+p.slug;
 const textKey=(p:CorpusPoem)=>p.poetSlug+'/'+p.originalText.normalize('NFKC').replace(/[\s\p{P}\p{M}]/gu,'').toLowerCase();
 for(const p of parsed){ids.set(p.id,(ids.get(p.id)||0)+1);keys.set(key(p),(keys.get(key(p))||0)+1);texts.set(textKey(p),(texts.get(textKey(p))||0)+1);}
 return parsed.filter(p=>poetSlugs.has(p.poetSlug)&&p.status==='published'&&p.authenticated&&p.rightsCleared&&p.editorialApproval&&ids.get(p.id)===1&&keys.get(key(p))===1&&texts.get(textKey(p))===1).sort((a,b)=>a.title.localeCompare(b.title));
}
export function getPublishedPoems(poetSlug?:string):CorpusPoem[] {
 try{const raw=JSON.parse(fs.readFileSync(path.join(process.cwd(),'.data','gkslri-corpus.json'),'utf8'));const rows=selectPublishedPoems(raw,new Set(getGkslriPoets().map(p=>p.slug)));return poetSlug?rows.filter(p=>p.poetSlug===poetSlug):rows;}catch{return [];}
}
export const corpusPath='/literary-journal/kashmir-corpus';
export const poemPath=(p:Pick<CorpusPoem,'poetSlug'|'slug'>)=>corpusPath+'/'+p.poetSlug+'/'+p.slug;

/** Working recovery editions (status='review'); clearly labeled and never counted as published. */
export function getLocalReviewPoems(poetSlug?:string):CorpusPoem[] {
 try {
  const validPoets=new Set(getGkslriPoets().map(p=>p.slug));
  if(poetSlug&&!validPoets.has(poetSlug))return [];
  const raw=JSON.parse(fs.readFileSync(path.join(process.cwd(),'.data','gkslri-corpus.json'),'utf8'));
  if(!Array.isArray(raw))return [];
  return raw.map(x=>poemSchema.safeParse(x)).flatMap(x=>x.success?[x.data]:[]).filter(p=>validPoets.has(p.poetSlug)&&(!poetSlug||p.poetSlug===poetSlug)&&p.status==='review');
 } catch{return [];}
}