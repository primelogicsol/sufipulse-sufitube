import 'server-only';
import { ingestAuthorizedAudio } from './ingest-authorized-audio';
import { isPrivateAudioStreamConfigured } from './private-audio-connection-resolver';
import { ingestSunoBrowserAudio, isLocalSunoBrowserAvailable } from './suno-browser-export';
import { renewableSourceStatus, resolveRenewableAudio } from '@/server/services/sufi-suno-renewable-source';

export function studioSunoImportStatus() {
  return {
    renewableSunoConnected: renewableSourceStatus().connected,
    streamConfigured: isPrivateAudioStreamConfigured(),
    localSunoBrowserAvailable: isLocalSunoBrowserAvailable(),
  };
}

/** Prefer the official renewable connection. Never silently bypass credit or authorization errors. */
export async function ingestStudioSunoAudio(assetId: string, destination: string, confirmDownload = false) {
  const status = studioSunoImportStatus();
  if (status.renewableSunoConnected) {
    return ingestAuthorizedAudio(assetId, destination, async (id) => {
      // Studio imports stream to the bounded decoder; do not use the public playback
      // buffer limit. Credit approval is scoped to this asset and never repeated on retry.
      let source = await resolveRenewableAudio(id, false, confirmDownload);
      const signal = AbortSignal.timeout(180_000);
      const fetchSource = () => fetch(source.url, { redirect: 'error', cache: 'no-store', signal });
      let response = await fetchSource();
      if ([401, 403, 410].includes(response.status)) {
        await response.body?.cancel();
        source = await resolveRenewableAudio(id, true);
        response = await fetchSource();
      }
      if (response.status !== 200 || !/^audio\/mpeg(?:;|$)/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        throw new Error('SUNO_MEDIA_UNAVAILABLE: Authorized audio was not returned.');
      }
      return response;
    });
  }
  if (status.streamConfigured) return ingestAuthorizedAudio(assetId, destination);
  if (status.localSunoBrowserAvailable) return ingestSunoBrowserAudio(assetId, destination);
  throw new Error('SUNO_CONNECTION_REQUIRED: Connect an authorized Suno audio source in Studio Audio Settings.');
}
