/** Read-only regression guard. No legacy import, refresh, reset, or write. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const baseline='67f655a5085360f968efad77899d7b79a22585b4';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const paths=git('ls-tree','-r','--name-only',baseline).split(/\r?\n/);
const selected=paths.filter(p=>/(analytics|global-reach|GlobalReach|GlobalAudience|discovery-intelligence|youtube-geography|youtube-studio-import|youtube-reach-reports|DiscoveryIntelligence)/.test(p)&&!p.startsWith('scripts/')&&!p.startsWith('docs/'));
for(const p of ['app/components/home/HeroSection.tsx','lib/cms-storage.ts','lib/cms-storage-server.ts','lib/database-schema.ts','lib/release-mapping.ts','server/storage/release-dto.ts','.data/youtube-studio-geography.json'])if(paths.includes(p)&&!selected.includes(p))selected.push(p);
assert.ok(selected.length>=35,'Protected baseline inventory unexpectedly incomplete');
for(const p of selected){
 assert.ok(fs.existsSync(p),'Missing protected file: '+p);
 const expected=git('rev-parse',baseline+':'+p);
 const actual=git('hash-object','--path='+p,p);
 assert.equal(actual,expected,'Protected source changed: '+p);
}
console.log('PASS '+selected.length+' original analytics, CMS and tracked geography files match frozen Git baseline');
const read=p=>fs.readFileSync(p,'utf8');
const homepage=read('app/page.tsx');
for(const marker of ['<HeroSection kpiStats={kpiStats} />','<HomeGlobalReachSection','<GlobalConsumptionSection />'])assert.ok(homepage.includes(marker),'Missing homepage metric section: '+marker);
const catalog=read('app/(public)/releases/ReleasesClientPage.tsx');
assert.ok(catalog.includes('<GlobalReachStrip'),'Original global reach strip missing');
assert.ok(catalog.includes('<ConsumptionCounter'),'Verified consumption missing');
assert.ok(catalog.includes('views: Number(r.viewCount ?? r.views ?? 0)'),'Original CMS view mapping missing');
const detail=read('app/(public)/release-detail/[slug]/page.tsx');
for(const marker of ['viewCount: Number(cmsRelease.viewCount ?? cmsRelease.views ?? 0)','likes: cmsRelease.likeCount || 0','<ConsumptionCounter','YouTube views (CMS snapshot)'])assert.ok(detail.includes(marker),'Missing release statistic: '+marker);
const nav=read('app/components/layout/DashboardLayout.tsx');
assert.ok(nav.includes('/admin/release-intelligence'),'URIE navigation missing');
assert.ok(nav.includes('/admin/youtube-analytics'),'Legacy YouTube analytics navigation missing');
console.log('PASS homepage, catalog, release and administration coexistence checks');
console.log('PRESERVATION_GUARD_PASS');