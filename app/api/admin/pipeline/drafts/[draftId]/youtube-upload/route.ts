import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import { getYouTubeConnection, CANONICAL_CHANNEL_ID } from '@/lib/youtube-connection';
import { pipelineDraftStorage, isValidDraftId, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import { offsetYouTubeSrt } from '@/server/services/youtube-caption-timeline';
import { CAPTION_TRACKS, chooseCaption, captionMatches, captionContentHash, providerFailure, type CaptionCode } from '@/server/services/youtube-delivery-recovery';
import { acquireStudioWorkerLock, releaseStudioWorkerLock, studioWorkerBusy } from '@/server/services/studio-worker-lock';
import { getStudioEnvironmentDescriptor } from '@/lib/studio-environment-governance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;
import { captureProductionUploadIntegrity, assertCurrentUploadMaster, validUploadIntegrity, readVerifiedUploadBlock, verifiedRemoteOffset, validUploadUrl, type UploadIntegrity } from '@/server/services/distribution-upload-integrity';
type Session = Partial<UploadIntegrity> & { url: string; offset: number; size: number; path: string; releaseId: string; videoId?: string; state: 'uploading' | 'completed'; attemptedThrough?: number; captionIntents?: Partial<Record<CaptionCode,{hash:string;createdAt:string;remoteId?:string}>>; captionProofs?: Partial<Record<CaptionCode,{hash:string;remoteId:string;verifiedAt:string}>>; };
const sessionPath = (id: string) => path.join(getDraftDir(id), 'youtube-upload-session.json');
function read(id: string): Session | null {
  try {
    const s=JSON.parse(fs.readFileSync(sessionPath(id), 'utf8')) as Session;
    if(!s||!['uploading','completed'].includes(s.state)||!s.releaseId||!Number.isSafeInteger(s.offset)||!Number.isSafeInteger(s.size)||s.size<=0||s.offset<0||s.offset>s.size||typeof s.path!=='string'||(s.state==='completed'&&(!/^[A-Za-z0-9_-]{11}$/.test(s.videoId||'')||s.offset!==s.size)))throw Error('INVALID_SESSION');
    return s;
  } catch (e: any) { if (e?.code === 'ENOENT') return null; throw new Error('UPLOAD_SESSION_RECOVERY_REQUIRED'); }
}
function save(id: string, session: Session) {
  const file = sessionPath(id), temp = file + '.tmp';
  const fd=fs.openSync(temp,'wx',0o600); try { fs.writeFileSync(fd,JSON.stringify(session)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
}
const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, code }, { status });

/**
 * Execute an HTTPS PUT against a validated `https://www.googleapis.com/upload/youtube/v3/videos` resumable URL
 * without WHATWG `fetch` (`redirect: 'error'`) rejecting Google's HTTP `308 Resume Incomplete` status as a redirect,
 * while still refusing to follow any `Location` redirect and allowing generous time for 8 MB video chunks.
 */
function httpsPutGoogleUpload(
  targetUrl: string,
  headers: Record<string, string>,
  bodyBuffer?: Buffer
): Promise<{ status: number; rangeHeader: string | null; locationHeader: string | null; rawBody: string; json: () => any }> {
  return new Promise((resolve, reject) => {
    if (!validUploadUrl(targetUrl)) {
      return reject(new Error('Invalid Google YouTube upload URL.'));
    }
    const parsed = new URL(targetUrl);
    const req = https.request(
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: 443,
        path: parsed.pathname + parsed.search,
        method: 'PUT',
        headers,
        timeout: 5 * 60_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const rawBody = Buffer.concat(chunks).toString('utf8');
          const rangeRaw = res.headers['range'];
          const locRaw = res.headers['location'];
          resolve({
            status: res.statusCode || 0,
            rangeHeader: Array.isArray(rangeRaw) ? rangeRaw[0] : rangeRaw ?? null,
            locationHeader: Array.isArray(locRaw) ? locRaw[0] : locRaw ?? null,
            rawBody,
            json: () => {
              try {
                return rawBody ? JSON.parse(rawBody) : {};
              } catch {
                return {};
              }
            },
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('YouTube chunk upload timed out; click Resume to continue safely.'));
    });
    req.on('error', reject);
    if (bodyBuffer && bodyBuffer.length > 0) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}
async function ownedToken(captions = false) {
  const connection = await getYouTubeConnection();
  const token = await connection.getAccessToken();
  if (!token) throw new Error('Connect your SufiPulse YouTube account with the upload permission first.');
  const permissionResponse = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { cache: 'no-store' });
  const permission = await permissionResponse.json().catch(() => ({}));
  if (!permissionResponse.ok || !String(permission.scope || '').split(' ').includes('https://www.googleapis.com/auth/youtube.upload')) {
    throw new Error('YouTube upload permission is missing. Click Connect YouTube for Upload to authorize this action.');
  }
  if (captions && !String(permission.scope || '').split(' ').includes('https://www.googleapis.com/auth/youtube.force-ssl')) {
    throw new Error('YouTube caption permission is missing. Reconnect the official channel to authorize captions.');
  }
  const response = await fetch('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true', {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.items) || !data.items.some((item: any) => item.id === CANONICAL_CHANNEL_ID)) {
    throw new Error('The connected Google account does not have authorized access to the official SufiPulse USA YouTube channel.');
  }
  return token;
}
async function linkVerifiedVideo(draftId: string, session: Session, videoId: string, token: string) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('YouTube returned an invalid video ID.');
  if(session.videoId&&session.videoId!==videoId)throw Error('UPLOAD_REMOTE_ID_CHANGED');
  // Preserve a provider-returned candidate before any fallible ownership/CMS lookup.
  if(!session.videoId){session.videoId=videoId;save(draftId,session);}
  const response = await fetch('https://www.googleapis.com/youtube/v3/videos?part=id,snippet,status&id=' + videoId, {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  const item = data?.items?.[0];
  if (!response.ok || item?.id !== videoId || item?.snippet?.channelId !== CANONICAL_CHANNEL_ID ||
      item?.status?.privacyStatus !== 'private') throw new Error('YouTube video ownership or private visibility could not be verified.');
  if(session.videoId && session.videoId!==videoId)throw Error('UPLOAD_REMOTE_ID_CHANGED');
  session.videoId = videoId; save(draftId, session);
  const release = cmsServerStorage.getRelease(session.releaseId);
  if (!release || release.studioProduction?.draftId!==draftId || release.status!=='approved' || release.visibility!=='private' || (release.youtubeId && release.youtubeId !== videoId)) throw new Error('CMS release is missing or already linked to another YouTube video.');
  const youtubeUrl = 'https://www.youtube.com/watch?v=' + videoId;
  cmsServerStorage.saveRelease({
    ...release, youtubeId: videoId, youtubeUrl, youtubeChannelId: CANONICAL_CHANNEL_ID,
    youtubeTitle: item.snippet.title,
    status: 'approved', visibility: 'private',
    distribution: { ...(release.distribution || {}), youtube: {
      ...((release.distribution || {}).youtube || { platform: 'youtube', isVisible: true }),
      platform: 'youtube', status: 'processing', url: youtubeUrl,
      isVerified: true, isVisible: false,
    } }, updatedAt: new Date().toISOString(),
  });
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (draft) {
    const now = new Date().toISOString();
    draft.publishingTx = {
      txId: 'youtube_' + draftId, status: 'PRIVATE_UPLOAD_COMPLETED', youtubeVideoId: videoId,
      youtubePrivacyStatus: 'private', cmsReleaseId: session.releaseId, lastAttemptAt: now,
      history: [{ timestamp: now, step: 'private_youtube_upload', status: 'success', details: 'Owned video ID verified and linked to existing CMS record' }],
    };
    pipelineDraftStorage.saveDraft(draft);
  }
  session.state = 'completed'; session.videoId = videoId; session.offset = session.size;
  save(draftId, session);
  return { videoId, youtubeUrl, cmsReleaseId: session.releaseId };
}
export async function GET(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await params;
  if(!isValidDraftId(draftId))return fail('Invalid draft ID.',400);
  if (!pipelineDraftStorage.getDraft(draftId)) return fail('Studio draft not found', 404);
  let s: Session | null; try { s = read(draftId); } catch { return fail('Upload session requires recovery.', 409, 'UPLOAD_SESSION_RECOVERY_REQUIRED'); }
  const draft = pipelineDraftStorage.getDraft(draftId);
  const recoveryRequired=fs.existsSync(sessionPath(draftId)+'.tmp')||(!s&&fs.existsSync(sessionPath(draftId)+'.start-intent'));
  const workerBusy=studioWorkerBusy(sessionPath(draftId)+'.lock');
  let uploadAuthorized = false;
  try {
    const token = await (await getYouTubeConnection()).getAccessToken();
    if (token) {
      const response = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { cache: 'no-store' });
      const details = await response.json().catch(() => ({}));
      uploadAuthorized = response.ok && String(details.scope || '').split(' ').includes('https://www.googleapis.com/auth/youtube.upload');
    }
  } catch { /* The UI must offer reconnection instead of claiming upload access. */ }
  return NextResponse.json(s ? { state: s.state, offset: s.offset, size: s.size, videoId: s.videoId,
    cmsReleaseId: s.releaseId, sourceIntegrity: validUploadIntegrity(s) ? 'bound' : 'legacy_unbound', captionTrackStatus: draft?.publishingTx?.captionTrackStatus || {}, uploadAuthorized, recoveryRequired, workerBusy, captionProofCount:Object.keys(s.captionProofs||{}).length } :
    { state: 'not_started', offset: 0, size: 0, uploadAuthorized, recoveryRequired, workerBusy }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await params;
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) return fail('Studio draft not found', 404);
  const body = await request.json().catch(() => ({}));
  if (!isValidDraftId(draftId)) return fail('Invalid draft ID.', 400);
  if (body.action === 'status') return GET(request, { params: Promise.resolve({ draftId }) });
  const envDesc = getStudioEnvironmentDescriptor();
  if (!envDesc.allowLiveExternalPublishing) {
    return fail(
      `External YouTube upload is blocked in the ${envDesc.badgeLabel} environment to protect live channels.`,
      403,
      'ENVIRONMENT_PUBLISHING_BLOCKED'
    );
  }
  const lock = sessionPath(draftId) + '.lock';
  if(!acquireStudioWorkerLock(lock))return fail('Upload busy or worker ownership requires review.',409,'UPLOAD_BUSY_OR_RECOVERY_REQUIRED');
  try {
  let session: Session | null; try { session = read(draftId); } catch { return fail('Upload session requires recovery.', 409, 'UPLOAD_SESSION_RECOVERY_REQUIRED'); }
  if(fs.existsSync(sessionPath(draftId)+'.tmp'))return fail('An interrupted session write needs reconciliation. Do not start another upload.',409,'UPLOAD_SESSION_RECOVERY_REQUIRED');
  if (body.action === 'captions') {
    if (!session || session.state !== 'completed' || !session.videoId) {
      return fail('The private YouTube video must be uploaded and verified before captions.', 409);
    }
    const code = String(body.language || '') as CaptionCode;
    const track = Object.prototype.hasOwnProperty.call(CAPTION_TRACKS,code)?CAPTION_TRACKS[code]:undefined;
    if (!track) return fail('Unsupported subtitle track.', 400);
    const file = path.join(getDraftDir(draftId), 'subtitles', track.file);
    if (!fs.existsSync(file) || fs.statSync(file).size < 30 || !draft.downstreamStatus.subtitlesValid) {
      return fail('Studio subtitle track is missing or unverified.', 422);
    }
    try {
      const master = draft.video?.formats?.lyric_master_landscape;
      if (!master || !validUploadIntegrity(session) || master.sha256 !== session.masterSha256 ||
          path.resolve(master.outputPath || '') !== path.resolve(session.path) ||
          typeof master.partASeconds !== 'number' || typeof master.partBSeconds !== 'number' ||
          typeof master.partCSeconds !== 'number' ||
          Math.abs(master.partASeconds + master.partBSeconds + master.partCSeconds - master.durationSeconds) > 0.15) {
        return fail('Caption timing requires the verified complete video upload and render receipt.', 409);
      }
      const shifted = offsetYouTubeSrt(fs.readFileSync(file, 'utf8'), master.partASeconds, master.partBSeconds, master.durationSeconds);
      // Rechecking a track invalidates its previous local content receipt until fresh readback passes.
      if(session.captionProofs?.[code]){delete session.captionProofs[code];save(draftId,session);}
      const token = await ownedToken(true);
      const ownership = await fetch('https://www.googleapis.com/youtube/v3/videos?part=id,snippet&id=' + session.videoId, {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
      });
      const owned = await ownership.json().catch(() => ({}));
      if (!ownership.ok || owned?.items?.[0]?.id !== session.videoId || owned.items[0].snippet?.channelId !== CANONICAL_CHANNEL_ID) {
        return fail('Caption target ownership could not be verified.', 409);
      }
      const listResponse = await fetch('https://www.googleapis.com/youtube/v3/captions?part=id,snippet&videoId=' + session.videoId, {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
      });
      const list = await listResponse.json().catch(() => ({}));
      if(!listResponse.ok){const f=providerFailure(listResponse.status,list);return fail(f.message,listResponse.status,f.code);}
      const existing=chooseCaption(list.items,session.videoId,track);
      const hash=captionContentHash(shifted);
      const prior=session.captionIntents?.[code];
      if(prior&&(prior.hash!==hash||(existing&&prior.remoteId&&prior.remoteId!==existing.id)))return fail('Caption source or remote identity changed. Review before retry.',409,'CAPTION_RECONCILIATION_REQUIRED');
      if(!existing&&prior)return fail('Previous caption insertion has an uncertain outcome. Check YouTube Studio; no duplicate will be inserted.',409,'CAPTION_RECONCILIATION_REQUIRED');
      let remoteStatus = existing?.snippet?.status;
      let remoteId=existing?.id as string|undefined;
      if (existing?.snippet?.isDraft || remoteStatus === 'failed') {
        return fail('An existing caption requires manual review; no track was replaced.', 409);
      }
      if (!existing) {
        const boundary = 'sufipulse_' + Date.now().toString(36);
        const captionMetadata = JSON.stringify({ snippet: { videoId: session.videoId, language: track.language,
          name: track.name, isDraft: false } });
        const payload = Buffer.concat([
          Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
            captionMetadata + '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n'),
          Buffer.from(shifted, 'utf8'), Buffer.from('\r\n--' + boundary + '--\r\n'),
        ]);
        session.captionIntents={...session.captionIntents,[code]:{hash,createdAt:new Date().toISOString()}};save(draftId,session);
        const response = await fetch('https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token,
            'Content-Type': 'multipart/related; boundary=' + boundary }, body: payload, cache: 'no-store',
        });
        const info = await response.json().catch(() => ({}));
        if(!response.ok){const f=providerFailure(response.status,info);return fail(f.message,response.status,f.code);}
        remoteId=typeof info?.id==='string'&&info.id?info.id:undefined;
        if(!remoteId)return fail('Caption response lacks a track identity. Reconcile before retrying.',409,'CAPTION_RECONCILIATION_REQUIRED');
        session.captionIntents[code]!.remoteId=remoteId;save(draftId,session);
        remoteStatus=info?.snippet?.status;
      }
      if (remoteStatus === 'failed') return fail('YouTube reported a caption processing failure.', 422);
      // Serving status alone does not prove the actual text or full-video timing.
      let trackStatus:'uploaded'|'pending'='pending';
      if(existing&&remoteStatus==='serving'&&remoteId){
        const remote=await fetch('https://www.googleapis.com/youtube/v3/captions/'+encodeURIComponent(remoteId)+'?tfmt=srt',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(30000)});
        if(!remote.ok){const f=providerFailure(remote.status,await remote.json().catch(()=>({})));return fail(f.message,remote.status,f.code);}
        if(!captionMatches(shifted,await remote.text()))return fail('Remote caption text or timing differs from approved subtitles. No track was replaced.',409,'CAPTION_CONTENT_REVIEW_REQUIRED');
        session.captionProofs={...session.captionProofs,[code]:{hash,remoteId,verifiedAt:new Date().toISOString()}};save(draftId,session);trackStatus='uploaded';
      }
      pipelineDraftStorage.mutateDraftSync(draftId,latest=>{
      if (latest.publishingTx && latest.publishingTx.youtubeVideoId === session!.videoId) {
        latest.publishingTx.captionTrackStatus = {
          ...(latest.publishingTx.captionTrackStatus || {}), [code]: trackStatus,
        };
        if (['PRIVATE_UPLOAD_COMPLETED', 'CAPTIONS_UPLOADED'].includes(latest.publishingTx.status) && Object.keys(CAPTION_TRACKS).every(key => latest.publishingTx!.captionTrackStatus?.[key] === 'uploaded' && !!session!.captionProofs?.[key as CaptionCode])) {
          latest.publishingTx.status = 'CAPTIONS_UPLOADED';
        }
      }});
      return NextResponse.json({ language: code, status: trackStatus, existing: Boolean(existing) });
    } catch (error: any) { return fail(error.message || 'YouTube caption upload failed.', 502); }
  }
  if (session?.state === 'completed') return NextResponse.json({ state: 'completed', videoId: session.videoId, cmsReleaseId: session.releaseId });
  if (body.action === 'start') {
    if (draft.publishingTx?.youtubeVideoId) {
      return fail(
        `A YouTube upload already exists for this composition (${draft.publishingTx.youtubeVideoId}). Duplicate uploads are blocked automatically.`,
        409,
        'DUPLICATE_YOUTUBE_UPLOAD_BLOCKED'
      );
    }
    if (session) return validUploadIntegrity(session) ? NextResponse.json({ state: session.state, offset: session.offset, size: session.size, resumed: true }) : fail('Legacy upload session requires reconciliation. Do not create another upload.', 409, 'LEGACY_UPLOAD_SOURCE_UNBOUND');
    if (fs.existsSync(sessionPath(draftId)+'.start-intent') || fs.existsSync(sessionPath(draftId)+'.tmp')) return fail('Previous upload initialization requires reconciliation.',409,'UPLOAD_START_RECONCILIATION_REQUIRED');
    if (body.confirmPrivateUpload !== true) return fail('Explicit approval for a private YouTube upload is required.', 403);
    const releaseId = String((draft.downstreamStatus as any)?.cmsReleaseId || 'studio_' + draftId);
    const release = cmsServerStorage.getRelease(releaseId);
    if (!release || !release.studioProduction?.approvedAt || release.studioProduction.draftId !== draftId ||
        release.status !== 'approved' || release.youtubeId) return fail('Release is not approved, already uploaded, or not linked to this Studio draft.', 409);
    if (draft.downstreamStatus.approvalStatus !== 'approved_for_publishing' || !draft.downstreamStatus.subtitlesValid ||
        draft.video?.status !== 'RENDERED') return fail('Master, captions or approval is not ready.', 422);
    // Upload the complete A+B+C landscape lyric master as ONE YouTube video.
    // The CMS may carry an obsolete outputPath from an earlier render revision.
    const selected = draft.video.formats?.lyric_master_landscape;
    const master = selected?.outputPath;
    if (!selected || !master || selected.width !== 1920 || selected.height !== 1080 ||
        !selected.partASeconds || !selected.partBSeconds || !selected.partCSeconds ||
        Math.abs((selected.partASeconds + selected.partBSeconds + selected.partCSeconds) - selected.durationSeconds) > 0.15 ||
        selected.durationSeconds < 300 || !selected.sha256 || !fs.existsSync(master)) {
      return fail('Full A+B+C Studio master is missing or does not match approved render timings and checksum.', 422);
    }
    try {
      const integrity = await captureProductionUploadIntegrity(draftId, master, selected.sha256);
      const token = await ownedToken();
      assertCurrentUploadMaster(draftId, {path:master,...integrity});
      const size = integrity.size;
      const metadata = { snippet: {
        title: (release.youtubeTitle || release.title).slice(0, 100),
        description: (release.youtubeDescription || release.description || release.title).slice(0, 4900),
        categoryId: '10',
      }, status: { privacyStatus: 'private', selfDeclaredMadeForKids: false } };
      const latestRelease=cmsServerStorage.getRelease(releaseId);
      if(!latestRelease||latestRelease.updatedAt!==release.updatedAt||latestRelease.status!=='approved'||latestRelease.youtubeId||latestRelease.studioProduction?.draftId!==draftId)throw Error('UPLOAD_RELEASE_CHANGED');
      const intent=sessionPath(draftId)+'.start-intent',intentFd=fs.openSync(intent,'wx',0o600);
      try{fs.writeFileSync(intentFd,JSON.stringify({releaseId,masterSha256:integrity.masterSha256,createdAt:new Date().toISOString()}));fs.fsyncSync(intentFd);}finally{fs.closeSync(intentFd);}
      const response = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
        body: JSON.stringify(metadata), cache: 'no-store',
      });
      const url = response.headers.get('location');
      if(!response.ok){const f=providerFailure(response.status,await response.json().catch(()=>({})));return fail(f.message,response.status,f.code);}
      if(!url||!validUploadUrl(url))return fail('Upload session response could not be verified. Reconcile before starting another upload.',409,'UPLOAD_START_RECONCILIATION_REQUIRED');
      save(draftId, { url, offset: 0, attemptedThrough:0, path: master, releaseId, state: 'uploading', ...integrity });
      fs.unlinkSync(intent);
      return NextResponse.json({ state: 'uploading', offset: 0, size });
    } catch (error: any) { return fail(error.message || 'YouTube upload initialization failed', 503); }
  }
  if (body.action !== 'chunk' || !session) return fail('Start the private upload first.', 409);
  if (session.state !== 'uploading') return fail('Session is no longer uploading.', 409);
  if (!validUploadIntegrity(session) || !validUploadUrl(session.url) || !Number.isSafeInteger(session.attemptedThrough) || session.attemptedThrough!<session.offset || session.attemptedThrough!>session.size) return fail('Legacy or invalid upload session requires reconciliation. Do not start another upload.', 409, 'UPLOAD_SOURCE_RECEIPT_REQUIRED');
  try {
    const token = await ownedToken();
    assertCurrentUploadMaster(draftId, session);
    if(session.videoId&&session.attemptedThrough===session.size){const verified=await linkVerifiedVideo(draftId,session,session.videoId,token);return NextResponse.json({state:'completed',...verified});}
    // Query Google for the committed offset; never assume the prior chunk reached YouTube.
    const query = await httpsPutGoogleUpload(session.url, {
      Authorization: 'Bearer ' + token,
      'Content-Length': '0',
      'Content-Range': 'bytes */' + session.size,
    });
    if (query.status === 200 || query.status === 201) {
      if(session.attemptedThrough!==session.size)return fail('Unexpected remote completion. Reconciliation required.',409,'RECONCILIATION_REQUIRED');
      const info = query.json();
      const verified = await linkVerifiedVideo(draftId, session, info.id, token);
      return NextResponse.json({ state: 'completed', ...verified });
    }
    if(query.status!==308||query.locationHeader){const f=providerFailure(query.status,query.json());return fail(f.message,query.status>=400?query.status:409,f.code);}
    const offset = verifiedRemoteOffset(query.rangeHeader, session.size, session.offset, session.attemptedThrough!, true);
    session.offset = offset; save(draftId, session);
    assertCurrentUploadMaster(draftId, session);
    const buffer = readVerifiedUploadBlock(session.path, session, offset);
    const length = buffer.length, end = offset + length;
    session.attemptedThrough=Math.max(session.attemptedThrough!,end); save(draftId,session);
    const response = await httpsPutGoogleUpload(
      session.url,
      {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'video/mp4',
        'Content-Length': String(length),
        'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + session.size,
      },
      buffer
    );
    if (response.status === 200 || response.status === 201) {
      if (end !== session.size) return fail('Unexpected early upload completion. Reconciliation required.', 409, 'RECONCILIATION_REQUIRED');
      const result = response.json();
      const verified = await linkVerifiedVideo(draftId, session, result.id, token);
      return NextResponse.json({ state: 'completed', ...verified });
    }
    if (response.status === 308 && !response.locationHeader) {
      session.offset = verifiedRemoteOffset(response.rangeHeader, session.size, offset, end);
      save(draftId, session);
      return NextResponse.json({ state: 'uploading', offset: session.offset, size: session.size });
    }
    const f=providerFailure(response.status,response.json());return fail(f.message,response.status||502,f.code);
  } catch (error: any) {
    return fail(error?.message || 'Upload interrupted. Resume to reconcile YouTube progress; do not start another upload.', 503);
  }
  } finally { releaseStudioWorkerLock(lock); }
}
