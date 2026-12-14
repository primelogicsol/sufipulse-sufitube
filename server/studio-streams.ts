import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DATA_DIR } from '@/lib/server-data-dir';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';

const root = path.join(DATA_DIR, 'sufiwave-streams');
export function studioGrant(id:string) {
  if (!/^studio_draft_[0-9]+_[a-f0-9]+$/.test(id)) return;
  try {
    const grant = JSON.parse(fs.readFileSync(path.join(root,'publication.json'),'utf8'))[id];
    if (grant?.enabled !== true || grant.publicStreamingAuthorized !== true || !/^[a-f0-9]{64}$/.test(grant.master)
      || !(Date.parse(grant.publishedAt)<=Date.now())) return;
    const draft = pipelineDraftStorage.getDraft(id.slice(7));
    if (draft?.downstreamStatus.approvalStatus !== 'approved_for_publishing' ||
      (draft.downstreamStatus as {cmsReleaseId?:string}).cmsReleaseId !== id ||
      draft.masterAudio?.sha256 !== grant.master) return;
    const file = path.join(root,grant.master+'.mp3');
    if (!fs.existsSync(file)) return;
    return {file,hash:String(grant.streamHash),duration:Number(grant.duration),publishedAt:String(grant.publishedAt)};
  } catch {return;}
}
export function playStudioStream(id:string, request:Request) {
  const grant=studioGrant(id);
  if (!grant) return new Response(null,{status:404});
  const bytes=fs.readFileSync(grant.file);
  if (createHash('sha256').update(bytes).digest('hex')!==grant.hash) return new Response(null,{status:404});
  const size=bytes.length;
  const headers=new Headers({'Content-Type':'audio/mpeg','Content-Disposition':'inline','Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  const range=request.headers.get('range');
  let start=0,end=size-1;
  if (range) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
      if(m[1] && m[2]) end=Math.min(size-1,Number(m[2]));
    }
    if(!m || start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
  }
  headers.set('Content-Length',String(end-start+1));
  return new Response(new Uint8Array(bytes.subarray(start,end+1)),{status:range?206:200,headers});
}
