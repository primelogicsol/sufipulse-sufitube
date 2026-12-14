import 'server-only';
import { createHash } from 'node:crypto';
import { getReleaseReadStore } from '@/server/storage/release-read-backend';
import { privateProductionSourceStorage } from '@/server/storage/private-production-source-storage';
import { isAssemblyDirectStreamCompatible } from '@/server/integrations/private-audio-assembly';
import { evaluateRadioEligibility } from '@/lib/sufi-fm-rights';
export async function getRadioRightsContext(id:string) {
 const release=await getReleaseReadStore().getById(id);
 if(!release)return null;
 const source=privateProductionSourceStorage.get(id);
 const duration=Number(source?.alignment?.durationSeconds);
 const fingerprint=source&&source.sourceAssetId&&Number.isFinite(duration)&&duration>0&&isAssemblyDirectStreamCompatible(source.assembly,source.sourceAssetId,duration)
  ? createHash('sha256').update(JSON.stringify([source.providerKey,source.sourceAssetId,duration,source.assembly||null])).digest('hex'):null;
 const releaseEligible=release.status==='published'&&release.visibility==='public'&&!['short','live'].includes(release.format)&&!['teaser','promo'].includes(release.releaseType);
 const record=privateProductionSourceStorage.getRadioRights(id);
 return {record,fingerprint,releaseEligible,sourceAssetId:source?.sourceAssetId||null,durationSeconds:duration,evaluation:evaluateRadioEligibility(record,fingerprint,releaseEligible)};
}
