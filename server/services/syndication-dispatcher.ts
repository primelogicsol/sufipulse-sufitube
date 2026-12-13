/**
 * server/services/syndication-dispatcher.ts
 *
 * Automated Multi-Platform Social & Search Syndication Dispatcher.
 * Automatically distributes release alerts, vertical teasers, and search engine pings
 * across Telegram, WhatsApp, Meta (Facebook/Instagram), and IndexNow on publish.
 */

import fs from 'node:fs';
import path from 'node:path';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import { generateSocialShareKit } from '@/lib/social-share-generator';
import { submitInstantIndexing, type IndexingResult } from '@/server/services/instant-indexer';
import { logger } from '@/app/lib/logger';
import { verifyDistributionPublication } from '@/server/services/distribution-publication-verifier';

export interface SyndicationDispatchResult {
  releaseId: string;
  slug: string;
  title: string;
  dispatchedAt: string;
  indexing: IndexingResult;
  telegram: {
    status: 'sent' | 'skipped' | 'failed';
    message?: string;
  };
  whatsapp: {
    status: 'ready' | 'sent' | 'skipped';
    kit: string;
    shareUrl: string;
  };
  meta: {
    status: 'sent' | 'skipped' | 'failed';
    message?: string;
  };
}

export async function dispatchReleaseSyndication(
  releaseId: string
): Promise<SyndicationDispatchResult> {
  const release = cmsServerStorage.getRelease(releaseId);
  if (!release) {
    throw new Error(`Release ${releaseId} not found in CMS storage`);
  }

  const proof = await verifyDistributionPublication(releaseId);
  if (!proof.ready) throw new Error('DISTRIBUTION_BLOCKED: ' + proof.code);
  if (!proof.websitePublished) throw new Error('DISTRIBUTION_BLOCKED: WEBSITE_NOT_PUBLISHED');
  // Legacy direct sends lack a durable idempotency ledger. Keep disabled until
  // the channel-specific verified publication queue replaces this path.
  throw new Error('DISTRIBUTION_BLOCKED: DURABLE_DISPATCH_QUEUE_REQUIRED');

}
