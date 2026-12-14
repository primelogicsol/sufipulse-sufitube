export type WaveDistributionSummary = {
  status: 'ready' | 'unavailable';
  deliveredDownloads: number | null;
  shareActions: number | null;
  sharedLinkVisits: number | null;
  downloadCountries: {code:string; downloads:number}[];
  topDownloaded: {releaseId:string; downloads:number}[];
};
﻿export type WaveCountry = { code: string; plays: number; hours: number; averageSeconds: number };
export type WaveSummary = {
  status: 'ready' | 'awaiting_data' | 'unavailable';
  distribution: WaveDistributionSummary;
  qualifiedPlays: number | null;
  listeningHours: number | null;
  averageListeningSeconds: number | null;
  completionRate: number | null;
  countriesReached: number | null;
  countries: WaveCountry[];
  firstMeasuredAt: string | null;
  measuredAt: string;
};
export type WaveAdminSummary = WaveSummary & {
  sessions: number | null;
  tracks: { releaseId: string; plays: number; hours: number }[];
};
