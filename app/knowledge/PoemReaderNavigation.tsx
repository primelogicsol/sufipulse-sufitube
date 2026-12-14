'use client';
import {useEffect} from 'react';
import Link from 'next/link';
import {ArrowLeft,ArrowRight,BookOpen} from 'lucide-react';
import {markOpened} from './reading-history';
import styles from './PoetLiterary.module.css';
type Neighbor={slug:string;title:string};
export default function PoemReaderNavigation({poet,slug,previous,next,index,total}:{poet:string;slug:string;previous?:Neighbor;next?:Neighbor;index:number;total:number}){
 useEffect(()=>{markOpened(poet,slug)},[poet,slug]);
 const base='/literary-journal/kashmir-corpus/'+poet+'/';
 return <nav className={styles.readerNavigation} aria-label="Continue reading"><p className={styles.kicker}>Continue your literary journey</p><p className={styles.muted}>Poem {index+1} of {total}</p><div className={styles.readerNeighbors}>{previous&&<Link href={base+previous.slug}><span><ArrowLeft size={16}/> Previous poem</span><strong>{previous.title}</strong></Link>}{next&&<Link href={base+next.slug}><span>Next poem <ArrowRight size={16}/></span><strong>{next.title}</strong></Link>}</div>{!next&&<p className={styles.muted}>You have reached the final poem in this collection.</p>}<Link className={styles.link} href={'/knowledge/poets/'+poet+'?resume='+encodeURIComponent(slug)+'#poetry'}><BookOpen size={17}/> Return to poetry collection</Link></nav>;
}
