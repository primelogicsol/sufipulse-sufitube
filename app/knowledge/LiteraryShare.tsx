'use client';
import {useState,useRef} from 'react';
import {Copy,Share2} from 'lucide-react';
import LiteraryCard,{type LiteraryCardData,type LiteraryCardMode} from './LiteraryCard';
import styles from './PoetLiterary.module.css';

export default function LiteraryShare({text,publicUrl,cardData,sourceText}:{text:string;publicUrl?:string;cardData:LiteraryCardData;sourceText:string}){
 const [open,setOpen]=useState(false);
 const [notice,setNotice]=useState('');
 const [manualText,setManualText]=useState<string|null>(null);
 const [mode,setMode]=useState<LiteraryCardMode>('english');
 const preview=useRef<HTMLTextAreaElement>(null);
 const selectedText=['SufiPulse | Global Kashmiri Sufi Literary Recovery Initiative',cardData.title,'Poet: '+cardData.poetName,!cardData.published?'Working edition: editorial review and rights clearance pending. Not a published edition.':'',cardData[mode],'Mystical Commentary',cardData.commentary,'Interpretation by SufiPulse Ahl-e-Tahreer Literary Journal & Discourse. Commentary is an interpretation, not the original verse.',sourceText,publicUrl||'https://sufipulse.com/knowledge'].filter(Boolean).join('\n\n');
 async function copy(value:string){
  try{await navigator.clipboard.writeText(value);setNotice('Complete literary edition copied. Paste it into your chosen post or correspondence.');}
  catch{setManualText(value);setOpen(true);setNotice('Automatic copying is unavailable. Select and copy the text below.');requestAnimationFrame(()=>{preview.current?.focus();preview.current?.select()});}
 }
 return <section className={styles.literaryShare} aria-labelledby="literary-share-heading">
  <p className={styles.kicker}>SufiPulse / Global Kashmiri Sufi Literary Recovery Initiative</p>
  <h2 id="literary-share-heading">Share this literary edition</h2>
  <p>Choose a poetry language. Every literary card includes mystical commentary in the approved SufiPulse design.</p>
  {!publicUrl&&<p className={styles.muted}>Working edition pending review and rights clearance. Copy or download for editorial correspondence; public Facebook sharing becomes available after publication.</p>}
  <div className={styles.literaryLanguageChoices} role="group" aria-label="Literary card language">
   {([{id:'english',label:'English'},{id:'urdu',label:'Urdu'},{id:'romanUrdu',label:'Roman Urdu'}] as const).map(x=><button type="button" key={x.id} aria-pressed={mode===x.id} onClick={()=>{setMode(x.id);setNotice('');}}>{x.label}</button>)}
  </div>
  <LiteraryCard data={cardData} mode={mode}/>
  <div className={styles.literaryShareActions}>
   <button type="button" className={styles.preservationContact} onClick={()=>copy(selectedText)}><Copy size={17} aria-hidden="true"/> Copy selected poetry + commentary</button>
   <button type="button" className={styles.preservationContact} onClick={()=>copy(text)}><Copy size={17} aria-hidden="true"/> {publicUrl?'Copy complete post':'Copy working edition'}</button>
   {publicUrl&&<a className={styles.preservationContact} href={'https://www.facebook.com/sharer/sharer.php?u='+encodeURIComponent(publicUrl)} target="_blank" rel="noopener noreferrer"><Share2 size={17} aria-hidden="true"/> Share on Facebook</a>}
   <button type="button" className={styles.literarySharePreview} aria-expanded={open} aria-controls="literary-share-preview" onClick={()=>{setManualText(null);setOpen(v=>!v);}}>{open?'Hide post text':'Preview complete post'}</button>
  </div>
  {open&&<textarea ref={preview} id="literary-share-preview" aria-label="Complete literary post text" value={manualText??text} readOnly rows={14} dir="auto"/>}
  <p role="status" aria-live="polite" className={styles.muted}>{notice}</p>
 </section>
}
