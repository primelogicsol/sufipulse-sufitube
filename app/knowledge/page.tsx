import React, { Suspense } from 'react';
import fs from 'fs';
import path from 'path';
import KnowledgeClient from './KnowledgeClient';
import LiteraryRecovery from './LiteraryRecovery';
import { Metadata } from 'next';
import { Layout } from '../components/layout/Layout';

const BASE_URL = 'https://sufipulse.com';

export const metadata: Metadata = {
  title: "SufiPulse GKSLRI | Global Kashmiri Sufi Literary Recovery Initiative",
  description: "Recovering and preserving Kashmiri Sufi poetry through the Global Kashmiri Sufi Literary Recovery Initiative, an initiative of SufiPulse USA and Ahl-e-Tahreer.",
  openGraph: {
    title: "SufiPulse GKSLRI | Global Kashmiri Sufi Literary Recovery Initiative | SufiPulse USA",
    description: "Recovering and preserving Kashmiri Sufi poetry through the Global Kashmiri Sufi Literary Recovery Initiative, an initiative of SufiPulse USA and Ahl-e-Tahreer.",
    type: "website",
  },
  alternates: {
    canonical: `${BASE_URL}/knowledge`,
  },
};

export default async function KnowledgeHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const dataPath = path.join(process.cwd(), '.data', 'knowledge-registry.json');
  let entities: any[] = [];
  try {
    if (fs.existsSync(dataPath)) {
      entities = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
      if (Array.isArray(entities)) {
          entities = entities.map(e => {
            const baseClass = e.class || e.type;
            const classes = baseClass === 'saint_poet' ? ['saint', 'poet', 'saint_poet'] : [baseClass];
            return { ...e, class: baseClass, classes };
          });
      }
    }
  } catch (e) {}

  const query = await searchParams;
  const legacy = query.view === 'archive' || query.class !== undefined || query.q !== undefined || query.page !== undefined;
  if (!legacy) {
    return (
      <Layout>
        <LiteraryRecovery entities={Array.isArray(entities) ? entities : []} />
      </Layout>
    );
  }

  // If the registry file is missing or empty, log an operational warning.
  // Do NOT substitute hardcoded numbers — showing invented statistics is worse
  // than showing zero.
  if (entities.length === 0) {
    console.error('[Knowledge] knowledge-registry.json is empty or missing. Metrics will show 0.');
  }

  // Calculate stats strictly from real persisted graph edges — zero fallback fabrication.
  let realEdgesCount = 0;
  try {
    const joinsPath = path.join(process.cwd(), '.data', 'joins.json');
    if (fs.existsSync(joinsPath)) {
      const joins = JSON.parse(fs.readFileSync(joinsPath, 'utf-8'));
      if (Array.isArray(joins)) realEdgesCount += joins.length;
    }
    const atlasRelsPath = path.join(process.cwd(), '.data', 'atlas_relationships.json');
    if (fs.existsSync(atlasRelsPath)) {
      const rels = JSON.parse(fs.readFileSync(atlasRelsPath, 'utf-8'));
      if (Array.isArray(rels)) realEdgesCount += rels.length;
    }
  } catch {}

  const total = entities.length;
  const stats = {
    totalEntities: total,
    atlasNodes: total,
    relationships: realEdgesCount,
    releases: entities.filter((e: any) => e.class === 'release').length,
    singers: entities.filter((e: any) => e.class === 'singer').length,
    songs: entities.filter((e: any) => e.class === 'song' || e.class === 'kalam').length,
    albums: entities.filter((e: any) => e.class === 'album').length,
    poetsWriters: entities.filter((e: any) => ['poet', 'writer', 'saint', 'person', 'saint_poet', 'traditional_poet'].includes(e.class)).length,
    concepts: entities.filter((e: any) => e.class === 'concept' || e.class === 'practice').length,
    traditions: entities.filter((e: any) => e.class === 'tradition' || e.class === 'order').length,
  };


  const itemListElement = entities.map((entity, index) => ({
    "@type": "ListItem",
    "position": index + 1,
    "url": `${BASE_URL}/knowledge/${entity.class}/${entity.slug}`,
    "name": entity.name || entity.title || entity.slug
  }));

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          {
            "@type": "ListItem",
            "position": 1,
            "name": "Home",
            "item": BASE_URL
          },
          {
            "@type": "ListItem",
            "position": 2,
            "name": "Knowledge Hub",
            "item": `${BASE_URL}/knowledge`
          }
        ]
      },
      {
        "@type": "CollectionPage",
        "@id": `${BASE_URL}/knowledge/#webpage`,
        "url": `${BASE_URL}/knowledge`,
        "name": "Sufi Knowledge Hub | SufiPulse USA",
        "description": "Explore the SufiPulse knowledge hub featuring Sufi music, kalam, poets, singers, spiritual concepts, traditions, and sacred sound archives.",
        "isPartOf": {
          "@id": `${BASE_URL}/#website`
        },
        "about": {
          "@type": "Thing",
          "name": "Sufism and Sufi Music"
        }
      },
      {
        "@type": "ItemList",
        "name": "Sufi Knowledge Entities",
        "description": "A living digital atlas of Sufi music, kalam, poetry, singers, saints, concepts, and spiritual traditions.",
        "itemListElement": itemListElement
      }
    ]
  };

  return (
    <Layout>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Suspense fallback={<div className="min-h-screen bg-[var(--color-midnight)]" />}>
        <KnowledgeClient entities={entities} stats={stats} />
      </Suspense>
    </Layout>
  );
}