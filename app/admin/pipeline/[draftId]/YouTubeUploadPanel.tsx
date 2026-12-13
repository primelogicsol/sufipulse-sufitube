"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

type Status = { state: 'not_started' | 'uploading' | 'completed'; offset: number; size: number; videoId?: string; cmsReleaseId?: string; captionTrackStatus?: Record<string, 'uploaded' | 'failed' | 'pending'>; uploadAuthorized?: boolean; recoveryRequired?:boolean; workerBusy?:boolean; captionProofCount?:number; };
export function YouTubeUploadPanel({ draftId, cmsReleaseId, onLinked }: {
  draftId: string; cmsReleaseId: string; onLinked?: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [captionBusy, setCaptionBusy] = useState(false);
  const [captionError, setCaptionError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const stopped = useRef(false);
  const url = '/api/admin/pipeline/drafts/' + encodeURIComponent(draftId) + '/youtube-upload';
  const refreshStatus=async()=>{const r=await fetch(url,{cache:'no-store'});const data=await r.json().catch(()=>({}));if(!r.ok){setError(data.error||'Upload status unavailable');setStatus(null);return;}if(data.state)setStatus(data);};
  useEffect(() => {
    stopped.current = false;
    void refreshStatus().catch(()=>setError('Upload status unavailable. Check status before retrying.'));
    return () => { stopped.current = true; };
  }, [url]);

  const invoke = async (action: string, confirmPrivateUpload = false): Promise<any> => {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, confirmPrivateUpload }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'YouTube upload failed');
    return result;
  };
  const connectYouTube = async () => {
    setConnecting(true); setError('');
    try {
      const response = await fetch('/api/admin/youtube-analytics/connect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnTo: '/admin/pipeline/' + draftId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.authUrl) throw new Error(data.error || 'Could not start YouTube authorization');
      window.location.assign(data.authUrl);
    } catch (err: any) {
      setError(err.message || 'Could not connect to YouTube'); setConnecting(false);
    }
  };
  const begin = async () => {
    if (busy||status?.recoveryRequired||status?.workerBusy) return;
    if (status?.state === 'not_started' && !window.confirm(
      'Upload ONE complete A+B+C Studio master and its four closed-caption tracks to the official SufiPulse USA YouTube channel as PRIVATE? ' +
      'It will not become public, and the existing CMS record will remain private.')) return;
    setBusy(true); setError(''); stopped.current = false;
    try {
      let next = status?.state === 'uploading' ? status : await invoke('start', true);
      setStatus(next);
      while (!stopped.current && next.state === 'uploading') {
        const priorOffset=next.offset;
        next = await invoke('chunk');
        if(next.state==='uploading'&&next.offset<=priorOffset)throw Error('YouTube has not confirmed additional bytes. Check status and resume after a pause.');
        if (stopped.current) break;
        setStatus(next);
      }
      if (next.state === 'completed' && !stopped.current) {
        await uploadCaptions(next.videoId);
        if (!stopped.current) onLinked?.();
      }
    } catch (err: any) {
      if (!stopped.current){setError(err.message || 'Upload paused. Check status before resuming.');await refreshStatus().catch(()=>{});}
    } finally { if (!stopped.current) setBusy(false); }
  };
  const uploadCaptions = async (videoId = status?.videoId) => {
    if (captionBusy || !videoId || status?.recoveryRequired || status?.workerBusy) return;
    setCaptionBusy(true); setCaptionError('');
    try {
      for (const code of ['ur', 'en', 'en-rom', 'ur-deva']) {
        if (stopped.current) break;
        await fetchCaption(code);
      }
      const response = await fetch(url, { cache: 'no-store' });
      if (response.ok) setStatus(await response.json());
    } catch (err: any) { setCaptionError(err?.message || 'Caption upload failed'); }
    finally { setCaptionBusy(false); }
  };
  const fetchCaption = async (code: string) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'captions', language: code }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(code + ': ' + (data.error || 'Upload failed'));
    setStatus(prev => prev ? { ...prev, captionTrackStatus: { ...(prev.captionTrackStatus || {}), [code]: data.status === 'uploaded' ? 'uploaded' : 'pending' } } : prev);
  };
  const percent = status?.size ? Math.min(100, Math.round(100 * status.offset / status.size)) : 0;
  return (
    <div className="space-y-3 rounded-xl border border-red-500/30 bg-red-950/15 p-4">
      <div>
        <h4 className="font-bold text-sm text-white">Upload Complete A + B + C Master to YouTube</h4>
        <p className="text-xs text-white/60 mt-1">
          One complete 1920 × 1080 video: Part A intro + Part B song + Part C post-song. Private first. The real YouTube ID is linked to the existing CMS release,
          not imported as a second release. Caption delivery starts after a successful private upload; public publishing remains a separate step.
        </p>
      </div>
      <button type="button" onClick={()=>{void refreshStatus().catch(()=>setError('Status check failed.'));}} disabled={busy||captionBusy} className="rounded border border-white/30 px-3 py-2 text-xs text-white disabled:opacity-50">Check YouTube upload status</button>
      {(status?.recoveryRequired||status?.workerBusy)&&<p role="status" className="text-xs text-amber-200">{status.recoveryRequired?'A previous operation requires reconciliation. Do not start another upload.':'An upload worker owns this draft. Check status after it finishes.'}</p>}
      {status?.state === 'completed' ? (
        <div className="space-y-2">
          <p className="text-emerald-400 text-xs font-semibold">Verified upload identity: {status.videoId}</p>
          <a className="block text-center rounded-lg bg-red-600 px-3 py-2 text-white text-xs font-bold"
            href={'https://studio.youtube.com/video/' + status.videoId + '/edit'} target="_blank" rel="noreferrer">
            Review Video in YouTube Studio
          </a>
          <div className="space-y-2 border-t border-white/10 pt-3">
            <p className="text-xs text-white/70">Caption content readback receipts: {status.captionProofCount||0} of 4. Check tracks again to verify their current text and timing.</p>
            <button type="button" onClick={() => uploadCaptions()} disabled={captionBusy || busy || status.recoveryRequired || status.workerBusy}
              className="w-full rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black disabled:opacity-50">
              {captionBusy ? 'Uploading Caption Tracks...' : 'Upload / Verify All 4 Caption Tracks'}
            </button>
            {captionError && <p role="alert" className="text-xs text-amber-300">{captionError}</p>}
          </div>
          <Link className="block text-center rounded-lg border border-amber-400/50 px-3 py-2 text-amber-300 text-xs font-bold"
            href={'/admin/cms-releases/' + (status.cmsReleaseId || cmsReleaseId)}>
            Continue in CMS Editor
          </Link>
        </div>
      ) : (
        <>
          {status?.state === 'uploading' && (
            <div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-red-500 transition-all" style={{ width: percent + '%' }} />
              </div>
              <p className="text-xs text-white/70 mt-1">{percent}% transferred to YouTube</p>
            </div>
          )}
          {status && !status.uploadAuthorized && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 space-y-2">
              <p className="text-xs text-amber-200">YouTube upload permission is not authorized. Reconnect your official SufiPulse channel before uploading. This will open Google’s authorization page.</p>
              <button type="button" onClick={connectYouTube} disabled={connecting}
                className="w-full rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black disabled:opacity-50">
                {connecting ? 'Opening Google authorization...' : 'Connect YouTube for Upload'}
              </button>
            </div>
          )}
          <button type="button" onClick={begin} disabled={busy || !status || !status.uploadAuthorized || status.recoveryRequired || status.workerBusy}
            className="w-full rounded-lg bg-red-600 hover:bg-red-500 px-3 py-3 text-xs text-white font-bold disabled:opacity-50">
            {busy ? 'Uploading to YouTube...' : status?.state === 'uploading' ? 'Resume Private YouTube Upload' : 'Upload Private to YouTube'}
          </button>

          <p className="text-[11px] text-white/50">If your connection stops, return and select Resume. Do not begin a second upload from YouTube Studio while a session is active.</p>
        </>
      )}
      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
    </div>
  );
}
