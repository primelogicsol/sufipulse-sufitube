/** All times are Part B audio coordinates, never full-video coordinates. */
export const CLIP_DURATIONS=[15,30,45,60,90] as const;
export type ClipLine={startSeconds:number;endSeconds:number;isProductionDirection?:boolean;section?:string;romanUrdu?:string;englishTranslation?:string;urduNastaliq?:string;devanagariUrdu?:string;text?:string};
export type ClipRange={start:number;end:number};
export type ClipCandidate=ClipRange & {id:string;target:number;duration:number;score:number;reason:string;firstLine:string;lastLine:string};
const ms=(v:number)=>Math.round(v*1000)/1000;
const normalized=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s]/gu,'').replace(/\s+/g,' ').trim();
export function vocalClipLines(lines:ClipLine[],duration:number):ClipLine[]{
 if(!Number.isFinite(duration)||duration<=0)throw new Error('INVALID_SONG_DURATION');
 const vocal=lines.filter(l=>!l.isProductionDirection);
 if(!vocal.length||vocal.some((l,i)=>!Number.isFinite(l.startSeconds)||!Number.isFinite(l.endSeconds)||l.startSeconds<0||l.endSeconds<=l.startSeconds||l.endSeconds>duration+0.001||(i>0&&l.startSeconds<vocal[i-1].endSeconds-0.001)||![l.romanUrdu,l.englishTranslation,l.urduNastaliq,l.devanagariUrdu].every(t=>typeof t==='string'&&t.trim())))throw new Error('INVALID_VOCAL_TIMELINE');
 return vocal;
}
export function validateClipRange(range:ClipRange,lines:ClipLine[],duration:number):ClipRange{
 const v=vocalClipLines(lines,duration);
 const start=ms(range.start),end=ms(range.end);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>duration+0.0001||end-start<5||end-start>90.0001)throw new Error('INVALID_CLIP_RANGE');
 if(v.some(l=>(start>l.startSeconds+0.001&&start<l.endSeconds-0.001)||(end>l.startSeconds+0.001&&end<l.endSeconds-0.001)))throw new Error('CLIP_CUTS_VOCAL_LINE');
 if(!v.some(l=>l.startSeconds>=start-0.001&&l.endSeconds<=end+0.001))throw new Error('NO_COMPLETE_VOCAL_LINE');
 return {start,end};
}
export function recommendClipRanges(lines:ClipLine[],duration:number):ClipCandidate[]{
 const v=vocalClipLines(lines,duration);
 const counts=new Map<string,number>();
 for(const l of v){const k=normalized(l.romanUrdu!);counts.set(k,(counts.get(k)||0)+1);}
 const all:ClipCandidate[]=[];
 for(const target of CLIP_DURATIONS){
  let best:ClipCandidate|undefined;
  for(let i=0;i<v.length;i++){
   for(let j=i;j<v.length;j++){
    const first=v[i],last=v[j],start=ms(first.startSeconds),end=ms(last.endSeconds),len=ms(end-start);
    if(len>target+0.001)break;
    if(len<Math.max(5,target*0.65))continue;
    const segment=v.slice(i,j+1);
    const repetition=segment.filter(l=>(counts.get(normalized(l.romanUrdu!))||0)>1).length/segment.length;
    const section=segment.some(l=>/chorus|hook|refrain|climax|bridge|tarana|urooj/i.test(l.section||''));
    const density=segment.reduce((a,l)=>a+l.endSeconds-l.startSeconds,0)/len;
    const overlap=all.reduce((a,x)=>Math.max(a,Math.max(0,Math.min(end,x.end)-Math.max(start,x.start))/Math.min(len,x.duration)),0);
    const score=45*(len/target)+25*repetition+10*Number(section)+15*density+5*(1-start/duration)-25*overlap;
    const c={id:'auto-'+target,target,start,end,duration:len,score:Math.round(score*100)/100,reason:section?'Labeled musical section':repetition>0?'Recurring lyrical hook':'Complete lyrical passage',firstLine:first.romanUrdu!,lastLine:last.romanUrdu!};
    if(!best||c.score>best.score)best=c;
   }
  }
  if(best)all.push(best);
 }
 return all;
}