import { publicAtmosphere, audioFile } from '@/server/services/atmosphere';
import fs from 'node:fs';
import { Readable } from 'node:stream';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const state = publicAtmosphere(req);
  const version = new URL(req.url).searchParams.get('v');
  if (!version) return Response.json({ enabled: state.available, volume: state.volume, version: state.available ? state.sourceVersion : null },{headers:{'Cache-Control':'no-store'}});
  if (!state.available || version !== state.sourceVersion) return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  const file = audioFile(version), size = fs.statSync(file).size;
  const headers: Record<string,string> = {'Content-Type':'audio/mp4','Accept-Ranges':'bytes','Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'};
  const range = req.headers.get('range');
  let start=0,end=size-1;
  if (range) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1]&&!m[2])) return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});
    if (!m[1]) {const suffix=Number(m[2]);start=Math.max(0,size-suffix);}
    else {start=Number(m[1]);if(m[2])end=Math.min(size-1,Number(m[2]));}
    if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=size) return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  headers['Content-Length']=String(end-start+1);
  const stream=fs.createReadStream(file,{start,end});
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{status:range?206:200,headers});
}
