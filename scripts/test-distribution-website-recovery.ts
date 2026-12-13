import assert from 'node:assert/strict';
import {selectWebsiteVerificationCandidates} from '../lib/distribution-website-recovery';
const valid={id:'a',status:'published',visibility:'public',publishedAt:'2026-12-12T06:00:00Z',youtubeId:'AbCdEf12345',studioProduction:{draftId:'draft_123_abcd'}};
assert.equal(selectWebsiteVerificationCandidates([valid]).total,1);
for(const bad of [{status:'approved'},{visibility:'private'},{publishedAt:'2026-12-11T23:59:59Z'},{publishedAt:'invalid'},{youtubeId:''},{studioProduction:undefined}])assert.equal(selectWebsiteVerificationCandidates([{...valid,...bad}]).total,0);
const r=selectWebsiteVerificationCandidates([valid,{...valid,id:'b',publishedAt:'2026-12-13T06:00:00Z'}],1);
assert.equal(r.total,2);assert.equal(r.scanLimitReached,true);assert.equal(r.rows[0].id,'b');
assert.equal(selectWebsiteVerificationCandidates([valid],0).rows.length,1);
console.log('PASSED 11 website recovery selection assertions');
