import Link from 'next/link';
import { ArrowRight, BookOpen, Feather, Globe2, LibraryBig } from 'lucide-react';
import styles from './LiteraryRecovery.module.css';
import { isGkslriPoet } from '@/lib/gkslri-poets';

type Entity = { slug: string; name?: string; title?: string; isActive?: boolean; isPublic?: boolean };

const featured = [
  { slug: 'sheikh-noor-ud-din-noorani', name: 'Sheikh Nooruddin Noorani', urdu: 'شیخ نور الدین نورانی', note: 'The Rishi tradition and the wisdom of the Shruk.' },
  { slug: 'lal-ded', name: 'Lal Ded', urdu: 'لل دید', note: 'The inward journey of the Kashmiri Vakh.' },
  { slug: 'shams-faqir', name: 'Shams Faqir', urdu: 'شمس فقیر', note: 'Divine longing and the language of the heart.' },
  { slug: 'samad-mir', name: 'Samad Mir', urdu: 'صمد میر', note: 'Spiritual transformation in mystical verse.' },
  { slug: 'ahad-zargar', name: 'Ahad Zargar', urdu: 'احد زرگر', note: 'The mystery of being and divine love.' },
  { slug: 'wahab-khar', name: 'Wahab Khar', urdu: 'وہاب کھار', note: 'The hidden meanings of Kashmiri kalam.' },
];

const editions = [
  { title: 'Urdu poetry', script: 'اردو شاعری', detail: 'A faithful literary rendering of the source text.' },
  { title: 'English poetry', script: 'English', detail: 'A translation that preserves meaning and poetic voice.' },
  { title: 'Roman Urdu', script: 'Roman Urdu', detail: 'An accessible transliteration of the Urdu edition.' },
  { title: 'Mystical commentary', script: 'Mystical commentary', detail: 'An original, clearly attributed interpretation of the spiritual meaning.' },
];

export default function LiteraryRecovery({ entities }: { entities: Entity[] }) {
  const available = [...featured.filter(p => entities.some(e => e.slug === p.slug && isGkslriPoet(e))), ...entities.filter(e => isGkslriPoet(e) && !featured.some(p => p.slug === e.slug)).map(e => ({slug:e.slug,name:e.name || e.title || e.slug,urdu:'',note:'Kashmiri mystical literary heritage.'}))];
  return (
    <div className={styles.root}>
      <section className={styles.hero} aria-labelledby="recovery-title">
        <div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <p className={styles.kicker}>SufiPulse USA <span>·</span> Ahl-e-Tahreer</p>
            <p className={styles.acronym}>SufiPulse GKSLRI</p>
            <h1 id="recovery-title">Global Kashmiri Sufi<br className={styles.desktopBreak} /> Literary Recovery Initiative</h1>
            <p className={styles.lead}>A living home for the mystical poetry of Kashmir. Recovering its scattered literary heritage, preserving its voice, and carrying its wisdom into the world.</p>
            <div className={styles.actions}>
              <a className={styles.primary} href="#voices">Discover the poets <ArrowRight size={17} aria-hidden="true" /></a>
              <a className={styles.secondary} href="#contribute">Contribute to the recovery</a>
            </div>
          </div>
          <div className={styles.manuscript} aria-hidden="true">
            <div className={styles.manuscriptFrame}>
              <span className={styles.ornament}>✦</span>
              <span className={styles.folioLabel}>THE KASHMIR CORPUS</span>
              <span className={styles.calligraphy} lang="ur" dir="rtl">کلامِ کشمیر</span>
              <span className={styles.folioRule}/>
              <span className={styles.folioTitle}>The poetry<br/>of the soul</span>
              <span className={styles.folioLabel}>PRESERVE · UNDERSTAND · SHARE</span>
              <span className={styles.ornament}>✦</span>
            </div>
          </div>
        </div>
        <div className={styles.heroBottom}><span>Kashmir's literary heritage</span><span>For readers across the world</span></div>
      </section>

      <section className={styles.paper} id="voices" aria-labelledby="voices-heading">
        <div className={styles.inner}>
          <div className={styles.sectionIntro}>
            <div><p className={styles.eyebrow}>I / The voices of Kashmir</p><h2 id="voices-heading">Poets who illuminate the unseen.</h2></div>
            <p>Discover the mystical poets of Kashmir. Their recovered poetry editions will be published through Ahl-e-Tahreer as they are authenticated and cleared for publication.</p>
          </div>
          <div className={styles.poetList}>
            {available.map((p, i) => (
              <Link className={styles.poet} key={p.slug} href={'/knowledge/poets/' + p.slug}>
                <span className={styles.index}>{String(i + 1).padStart(2, '0')}</span>
                <span><span className={styles.poetUrdu} lang="ur" dir="rtl">{p.urdu}</span><span className={styles.poetName}>{p.name}</span><span className={styles.poetNote}>{p.note}</span></span>
                <ArrowRight size={19} aria-hidden="true" />
              </Link>
            ))}
          </div>
          {available.length === 0 && <p>Kashmiri poet profiles are currently unavailable. Please revisit this collection.</p>}
        </div>
      </section>

      <section className={styles.edition} id="reading-editions" aria-labelledby="editions-heading">
        <div className={styles.inner}>
          <p className={styles.eyebrow}>II / The SufiPulse Kashmir Corpus</p>
          <h2 id="editions-heading">One poem. Four ways to enter its world.</h2>
          <p className={styles.editionLead}>Each future corpus edition will unite four literary layers, with the original source and attribution preserved for verification.</p>
          <div className={styles.editions}>
            {editions.map((e, i) => <article key={e.title} className={styles.editionItem}><span className={styles.index}>0{i+1}</span><h3>{e.title}</h3><p>{e.detail}</p></article>)}
          </div>
          <div className={styles.editorialNote}><BookOpen size={23} aria-hidden="true"/><p><strong>Editorial home: Ahl-e-Tahreer Literary Journal.</strong> The dedicated poetry corpus is in preparation; existing essays and literary reflections are available now.</p><Link className={styles.textLink} href="/literary-journal/kashmir-corpus">Explore the Kashmir Corpus <ArrowRight size={16} aria-hidden="true"/></Link></div>
        </div>
      </section>

      <section className={styles.paper} aria-labelledby="recovery-heading">
        <div className={styles.inner}>
          <div className={styles.sectionIntro}><div><p className={styles.eyebrow}>III / A global recovery effort</p><h2 id="recovery-heading">From scattered pages to a living literary heritage.</h2></div><p>Our ambition is to build the most comprehensive authenticated collection of Kashmiri Sufi poetry, without losing the integrity of a single verse.</p></div>
          <div className={styles.recoveryGrid}>
            <article><LibraryBig aria-hidden="true"/><h3>Literary archives</h3><p>Recover qualifying works from digitized books, collected editions, public archives and research institutions.</p></article>
            <article><Globe2 aria-hidden="true"/><h3>Global diaspora</h3><p>Reconnect literary collections, translations and manuscripts preserved by Kashmiris around the world.</p></article>
            <article><Feather aria-hidden="true"/><h3>Family manuscripts</h3><p>Invite custodians to share privately preserved poetry with permission, attribution and care.</p></article>
          </div>
        </div>
      </section>

      <section className={styles.contribute} id="contribute" aria-labelledby="contribute-heading">
        <div className={styles.inner}><p className={styles.eyebrow}>IV / An invitation to preserve</p><h2 id="contribute-heading">Let no mystical verse disappear.</h2><p>If your family holds a manuscript, a rare collection, a translation or a remembered poem, we invite you to contact SufiPulse. Ownership, permission and attribution come first.</p><Link className={styles.primary} href="/contact">Contact SufiPulse <ArrowRight size={17} aria-hidden="true"/></Link></div>
      </section>
    </div>
  );
}
