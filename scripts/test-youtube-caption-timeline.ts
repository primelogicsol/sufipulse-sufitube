import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { offsetYouTubeSrt } from '../server/services/youtube-caption-timeline';
const s='1\n00:00:06,660 --> 00:00:11,160\nText\n\n2\n00:05:14,540 --> 00:05:18,020\nEnd\n';
assert.match(offsetYouTubeSrt(s,5,324,937.04), /00:00:11,660 --> 00:00:16,160/);
assert.match(offsetYouTubeSrt(s,5,324,937.04), /00:05:19,540 --> 00:05:23,020/);
assert.throws(()=>offsetYouTubeSrt(s,5,300,937.04));
assert.throws(()=>offsetYouTubeSrt(s,-1,324,937.04));
assert.throws(()=>offsetYouTubeSrt('bad',5,324,937.04));
assert.throws(()=>offsetYouTubeSrt(s.replace('00:05:14,540','00:00:10,000'),5,324,937.04));
assert.match(offsetYouTubeSrt('1\n00:00:59,900 --> 00:01:00,200\nText\n',0.2,61,70),/00:01:00,100 --> 00:01:00,400/);
const folder=path.basename(process.argv[1]||'')==='run-server-ts.cjs'?process.argv[3]:process.argv[2];
if(folder) for(const name of ['ur','en','ur-deva','en-rom']){
 const out=offsetYouTubeSrt(fs.readFileSync(path.join(folder,name+'.srt'),'utf8'),5,324,937.04);
 assert.equal((out.match(/ --> /g)||[]).length,81);
 console.log(name+': 81 cues; '+out.split('\n')[1]+'; '+out.trim().split('\n').filter(l=>l.includes(' --> ')).at(-1));
}
console.log('Caption timing tests passed');
