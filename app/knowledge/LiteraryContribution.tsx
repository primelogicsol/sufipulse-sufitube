'use client';
import {useState,type FormEvent} from 'react';
import Link from 'next/link';
import {useFormSecurity} from '@/app/hooks/useFormSecurity';
import styles from './PoetLiterary.module.css';
export default function LiteraryContribution({poetName,poetSlug}:{poetName:string;poetSlug:string}){
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [receipt,setReceipt]=useState<{inquiryId:string;trackingToken:string}|null>(null);
 const {botCheck,setBotCheck,verifySecurity}=useFormSecurity();
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;setError('');
  if(!verifySecurity()){setError('Please wait a moment and try again.');return}
  const f=new FormData(e.currentTarget);
  const field=(key:string)=>String(f.get(key)||'').trim();
  const message=['GKSLRI literary recovery contribution','Poet: '+poetName,'Poet registry: '+poetSlug,'Material: '+field('material'),'Source / provenance: '+field('provenance'),'Ownership / permission: '+field('permission'),'Source link: '+(field('sourceLink')||'Not supplied'),'Description / verse: '+field('description'),'Consent: contact for review; no publication permission inferred.'].join('\n');
  if(message.length>5000){setError('Please shorten your description or provenance to fit 5,000 characters.');return}
  setBusy(true);
  try{
   const res=await fetch('/api/contacts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:field('name'),email:field('email'),subject:('GKSLRI literary contribution: '+poetName).slice(0,300),category:'contributor_inquiry',message,_bot_check:botCheck})});
   const result=await res.json().catch(()=>({}));
   if(!res.ok||typeof result.inquiryId!=='string'||typeof result.trackingToken!=='string')throw new Error(typeof result.error==='string'?result.error:result.error?.message||'Submission could not be confirmed. Please try again.');
   setReceipt({inquiryId:result.inquiryId,trackingToken:result.trackingToken});
  }catch(err){setError(err instanceof Error?err.message:'Unable to submit. Please try again.')}finally{setBusy(false)}
 }
 return <section className={styles.contributionForm} id="contribute-literary-material" aria-labelledby="contribution-heading">
  <p className={styles.kicker}>Literary recovery / Public contribution</p><h3 id="contribution-heading">Contribute literary material for {poetName}</h3>
  {receipt?<div role="status"><h4>Contribution received</h4><p>Your reference: <strong>{receipt.inquiryId}</strong>. Keep this reference for correspondence. Submission does not confer publication approval.</p><Link className={styles.preservationContact} href={'/inquiries/'+encodeURIComponent(receipt.inquiryId)+'?token='+encodeURIComponent(receipt.trackingToken)}>Track your contribution</Link><p>Keep your private tracking link secure.</p></div>:<>
  <p>Share a manuscript lead, remembered verse, rare publication or translation. If you hold private scans or original manuscripts, describe them here first; the editorial team can arrange further contact. Do not upload or disclose private material without permission.</p>
  <form onSubmit={submit} className={styles.contributionFields}>
   <label>Poet<input value={poetName} readOnly aria-readonly="true"/></label>
   <label>Your name<input name="name" autoComplete="name" required minLength={2} maxLength={120}/></label>
   <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>
   <label>Type of material<select name="material" required defaultValue=""><option value="" disabled>Select material type</option>{['Family manuscript','Rare book or printed collection','Remembered or oral verse','Written poem or transcription','Translation or commentary','Scholarly reference','Other literary material'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label className={styles.contributionWide}>Source and provenance<textarea name="provenance" required maxLength={700} rows={3} placeholder="Author, collector, title, date, place, family history or source of attribution"/></label>
   <label className={styles.contributionWide}>Ownership and permission<select name="permission" required defaultValue=""><option value="" disabled>Select your relationship to this material</option>{['I hold the material and can discuss permission','I represent its owner or custodian','Publicly available reference; rights need verification','I know of the material; ownership or permission is uncertain'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label className={styles.contributionWide}>Source link (optional)<input name="sourceLink" type="url" maxLength={500} placeholder="https://..."/></label>
   <label className={styles.contributionWide}>Description or remembered verse<textarea name="description" required minLength={10} maxLength={3000} rows={6} dir="auto" placeholder="Describe the material or enter the original verse, if you have permission to share it."/></label>
   <label hidden aria-hidden="true">Leave empty<input tabIndex={-1} autoComplete="off" value={botCheck} onChange={e=>setBotCheck(e.target.value)}/></label>
   <label className={styles.contributionConsent}><input type="checkbox" required/> <span>I consent to being contacted about this contribution. I understand that attribution, ownership and publication permissions must be assessed separately.</span></label>
   {error&&<p className={styles.contributionWide} role="alert">{error}</p>}
   <button className={styles.preservationContact} disabled={busy} type="submit">{busy?'Submitting...':'Submit literary contribution'}</button>
  </form></>}
 </section>
}
