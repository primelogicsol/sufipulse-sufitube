'use client';
import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
export function PortalVisitorCounter() {
  const [total,setTotal] = useState<number|null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetch('/api/public/portal-visitors',{cache:'no-store',signal:controller.signal})
      .then(r=>r.ok?r.json():null)
      .then(data=>{if(Number.isSafeInteger(data?.total)&&data.total>=0)setTotal(data.total);})
      .catch(()=>{});
    void load();
    const onRecorded = () => {void load();};
    window.addEventListener('sp-portal-visitor-recorded',onRecorded);
    return ()=>{controller.abort();window.removeEventListener('sp-portal-visitor-recorded',onRecorded);};
  },[]);
  if(total===null)return null;
  return <div data-portal-visitors className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
    <Users size={15} aria-hidden="true" className="shrink-0 text-[var(--color-gold)]"/>
    <span>Portal Visitors:</span>
    <span className="font-semibold tabular-nums text-[var(--color-gold)]" aria-live="polite">{total.toLocaleString('en-US')}</span>
  </div>;
}
