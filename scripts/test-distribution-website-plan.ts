import assert from 'node:assert/strict';
import type { CMSRelease } from '../lib/cms-storage';
import type { Gate } from '../lib/distribution-publication-gate';
import { planWebsitePublication,type WebsiteInput } from '../lib/distribution-website-plan';
const r={id:'fixture',title:'New song',slug:'new-song',youtubeId:'AbCdEf12345',status:'approved',visibility:'private',canonicalLyrics:{status:'APPROVED',text:'original'},thumbnailUrl:'/api/admin/thumbnail',canonicalThumbnail:'/api/admin/thumbnail',description:'Editorial content',lyrics:{},availableLanguages:[]} as unknown as CMSRelease;
const proof:Gate={ready:true,videoId:r.youtubeId,youtubeUrl:'https://www.youtube.com/watch?v='+r.youtubeId,releaseUrl:'https://sufipulse.com/release-detail/'+r.slug,youtubePublishedAt:'2026-12-12T06:00:00Z',websitePublished:false};
const input:WebsiteInput={valid:true,sessionBound:true,offset:5,duration:20,artworkUrl:'https://i.ytimg.com/vi/AbCdEf12345/hqdefault.jpg',channelId:'official',lines:[{startSeconds:1,endSeconds:2,urduNastaliq:'Urdu',romanUrdu:'Roman',devanagariUrdu:'Hindi',englishTranslation:'English'}]};
const now='2026-12-12T07:00:00Z';
let count=0;
function test(name:string,fn:()=>void){fn();count++;console.log('PASS '+name)}
function run(release=r,p:Gate=proof,i=input,c=[r]){return planWebsitePublication(release,p,i,c,now)}
function deny(result:ReturnType<typeof run>,code:string){assert.deepEqual(result,{state:'blocked',code})}
test('verified release produces one public record preserving editorial identity',()=>{const out=run();assert.equal(out.state,'ready');if(out.state==='ready'){assert.equal(out.release.id,r.id);assert.equal(out.release.description,r.description);assert.deepEqual(out.release.canonicalLyrics,r.canonicalLyrics);assert.equal(out.release.status,'published');assert.equal(out.release.visibility,'public');assert.equal(out.release.youtubeId,r.youtubeId);assert.equal(out.release.thumbnailUrl,input.artworkUrl);assert.equal(out.release.subtitleCues?.[0].startTime,'00:00:06.000');assert.equal(out.release.subtitleCues?.[0].endTime,'00:00:07.000');assert.equal(Object.keys(out.release.subtitleTranslations||{}).length,4);assert.equal(r.status,'approved');assert.deepEqual(run(out.release),{state:'already_published'});}});
test('unverified proof blocked',()=>deny(run(r,{ready:false,code:'WRONG_CHANNEL'}),'WRONG_CHANNEL'));
test('duplicate video blocked',()=>deny(run(r,proof,input,[r,{...r,id:'other',slug:'other'}]),'DUPLICATE_CANONICAL_IDENTITY'));
test('duplicate slug blocked',()=>deny(run(r,proof,input,[r,{...r,id:'other',youtubeId:'OtherVid123'}]),'DUPLICATE_CANONICAL_IDENTITY'));
test('synthetic transaction blocked',()=>deny(run(r,proof,{...input,sessionBound:false}),'REAL_UPLOAD_SESSION_REQUIRED'));
test('editorial hold blocked',()=>deny(run({...r,publicationOverride:true}),'EDITORIAL_HOLD'));
test('historical proof blocked',()=>deny(run(r,{...proof,youtubePublishedAt:'2026-12-11T00:00:00Z'}),'HISTORICAL_RELEASE'));
test('wrong artwork blocked',()=>deny(run(r,proof,{...input,artworkUrl:'https://i.ytimg.com/vi/OtherVid123/hqdefault.jpg'}),'PUBLIC_ARTWORK_REQUIRED'));
test('invalid timing blocked',()=>deny(run(r,proof,{...input,offset:-1}),'STUDIO_TIMELINE_INVALID'));
test('missing translation blocked',()=>deny(run(r,proof,{...input,lines:[{...input.lines[0],englishTranslation:''}]}),'INCOMPLETE_CAPTION_TRACKS'));
test('partial editorial captions protected',()=>deny(run({...r,subtitleTranslations:{ur:{old:'approved existing words'}}}),'EXISTING_EDITORIAL_CAPTIONS_REQUIRE_REVIEW'));
test('unapproved lyrics blocked',()=>deny(run({...r,canonicalLyrics:undefined}),'APPROVED_LYRICS_REQUIRED'));
test('existing public artwork preserved',()=>{const out=run({...r,thumbnailUrl:'https://sufipulse.com/cover.jpg'});assert.equal(out.state,'ready');if(out.state==='ready')assert.equal(out.release.thumbnailUrl,'https://sufipulse.com/cover.jpg')});
console.log('PASSED '+count+' tests');