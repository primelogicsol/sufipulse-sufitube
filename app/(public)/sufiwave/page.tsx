import type { Metadata } from 'next';
import { loadCatalogue } from '@/server/home-wave';
import SufiWaveCatalogue, { type WaveTrack } from './SufiWaveCatalogue';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'SufiWave by SufiPulse USA',
  description: 'Explore the SufiPulse audio catalogue, sacred poetry and release details.',
  robots: { index: false, follow: true },
};

export default async function SufiWavePage({searchParams}: {searchParams: Promise<{track?: string; via?: string; view?: string}>}) {
  const params = await searchParams;
  let tracks: WaveTrack[] = [];
  let loadFailed = false;
  try { tracks = (await loadCatalogue()).map(({releaseId, ...track}) => track); } catch { loadFailed = true; }
  return <SufiWaveCatalogue tracks={tracks} loadFailed={loadFailed} initialTrack={typeof params.track==='string'?params.track:''} sharedArrival={params.via==='share'} listeningView={params.view==='audio'} />;
}
