import Link from 'next/link';
import {ArrowRight,BookOpen} from 'lucide-react';
import {kashmiriPoets} from '@/lib/gkslri-poets';
import {getPublishedPoems,getLocalReviewPoems} from '@/lib/gkslri-corpus';
import PoemIndex from './PoemIndex';
import LiteraryContribution from './LiteraryContribution';
import styles from './PoetLiterary.module.css';
function LiteraryTimeline({notes}:{notes:string}) {
 const events=notes.split(/(?:^|\s)\u2022\s*/).map(s=>s.trim()).filter(Boolean);
 return <section className={styles.history} aria-labelledby="timeline-heading">
   <p className={styles.kicker}>Life and legacy</p>
   <h3 id="timeline-heading">A journey through time</h3>
   <ol className={styles.timeline}>
    {events.map((event,i)=>{
      const match=event.match(/^(.{1,60}?)\s+\u2014\s+([\s\S]+)$/);
      return <li key={i}><div className={styles.timelineEntry}>
       {match&&<span className={styles.timelineDate}>{match[1]}</span>}
       <p>{match?match[2]:event}</p>
      </div></li>;
    })}
   </ol>
 </section>;
}
export default function PoetLiterary({entity}:{entity:any}){
 const info=kashmiriPoets[entity.slug];const name=entity.name||entity.title;
 const poems=getPublishedPoems(entity.slug);const review=getLocalReviewPoems(entity.slug);const entries=poems.map(p=>({slug:p.slug,poetSlug:p.poetSlug,title:p.title,themes:p.themes,excerpt:p.english.split('\n')[0].slice(0,180),searchText:[p.title,p.urdu,p.english,p.romanUrdu,p.commentary,...p.themes].join(' ')}));
 const bio=entity.article||entity.sections?.biography||entity.longDescription||entity.shortDescription||'';
 const sources=(Array.isArray(entity.sameAs)?entity.sameAs:[]).filter((x:unknown)=>typeof x==='string'&&/^https?:\/\//i.test(x));
 return <div className={styles.root}><header className={styles.hero}><div className={styles.wrap}><Link href="/knowledge#voices" className={styles.back}>SufiPulse GKSLRI / The voices of Kashmir</Link><p className={styles.kicker}>Ahl-e-Tahreer · The Kashmir Corpus</p>{info?.urdu&&<p lang="ur" dir="rtl" className={styles.urduName}>{info.urdu}</p>}<h1>{name}</h1>{info?.label&&<p className={styles.alias}>{info.label}</p>}<p className={styles.heroIntro}>{String(entity.shortDescription||entity.summary||'').split('\n')[0]}</p><nav className={styles.nav} aria-label="Poet sections"><a href="#poetry">Poetry collection</a><a href="#biography">Biography</a><a href="#sources">Literary sources</a></nav></div></header><section className={styles.section} id="poetry"><div className={styles.wrap}><p className={styles.kicker}>I / The collected poetry</p><h2>Explore the mystical verses.</h2><p className={styles.muted}>Urdu poetry · English poetry · Roman Urdu · Mystical commentary</p>{entries.length>0&&<PoemIndex entries={entries}/>}
{entries.length===0&&review.length===0&&<section className={styles.empty}><p className={styles.kicker}>Literary recovery in progress</p><h3>Recovering the mystical legacy of {name}.</h3><p>SufiPulse Ahl-e-Tahreer Literary Journal &amp; Discourse is undertaking the recovery, documentation, translation and mystical interpretation of the literary works of {name}.</p><p className={styles.kicker}>The forthcoming literary collection</p><div className={styles.forthcomingLayers}>{['Urdu Poetry','English Poetry','Roman Urdu','Mystical Commentary'].map(layer=><div key={layer}><BookOpen size={19} aria-hidden="true"/><span>{layer}</span><small>Forthcoming</small></div>)}</div></section>}
{review.length>0&&<section className={styles.empty}><p className={styles.kicker}>Local editorial preview · Recovery collection</p><h3>Recovered mystical verses</h3><p className={styles.muted}>{review.length} source-backed working editions. Transcriptions, translations and commentary await human review. Not published.</p><PoemIndex preview entries={review.map(p=>({slug:p.slug,poetSlug:p.poetSlug,title:p.title,themes:p.themes,excerpt:p.urdu.split('\n')[0],searchText:[p.title,p.urdu,p.english,p.romanUrdu,p.commentary,...p.themes].join(' ')}))}/></section>}<section className={styles.preservationInvitation} aria-labelledby="poetry-preservation-heading"><p className={styles.kicker}>IV / An invitation to preserve</p><h2 id="poetry-preservation-heading">Let no mystical verse disappear.</h2><p>If your family holds a manuscript, a rare collection, a translation or a remembered poem by {name}, we invite you to contact SufiPulse and help preserve this literary heritage. Ownership, permission and attribution come first.</p><a className={styles.preservationContact} href="#contribute-literary-material">Contribute a Manuscript or Poem <ArrowRight size={17} aria-hidden="true"/></a></section><LiteraryContribution key={entity.slug} poetName={name} poetSlug={entity.slug}/></div></section><section className={styles.sectionAlt} id="biography"><div className={styles.wrap}><p className={styles.kicker}>II / Life and literary heritage</p><h2>Biography</h2>{(entity.birthDate||entity.deathDate)&&<p className={styles.alias}>{[entity.birthDate,entity.deathDate].filter(Boolean).join(' – ')}</p>}<div className={styles.prose}>{String(bio).split(/\n+/).filter(Boolean).map((p,i)=><p key={i}>{p}</p>)}</div>{entity.historicalNotes&&<LiteraryTimeline notes={entity.historicalNotes}/>}{entity.theologicalNotes&&<section className={styles.spiritualContext}><p className={styles.kicker}>Spiritual thought</p><h3>Mystical philosophy</h3>{String(entity.theologicalNotes).split(/\n+/).filter(Boolean).map((p,i)=><p key={i}>{p}</p>)}</section>}</div></section><section className={styles.section} id="sources"><div className={styles.wrap}><p className={styles.kicker}>III / Provenance</p><h2>Literary sources</h2><p className={styles.muted}>Existing biographical references. Each published poem carries its own edition, locator and rights attribution.</p>{sources.length?<ul className={styles.sources}>{sources.map((s:string)=><li key={s}><a href={s} target="_blank" rel="noopener noreferrer">{s}</a></li>)}</ul>:<p>Biographical source documentation is in progress.</p>}<Link className={styles.link} href="/literary-journal/kashmir-corpus"><BookOpen size={18}/> Explore the Ahl-e-Tahreer Kashmir Corpus <ArrowRight size={16}/></Link></div></section></div>;
}
