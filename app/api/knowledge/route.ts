import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '@/lib/server-data-dir';

let cachedMtimeMs = -1;
let cachedPayload: { nodes: any[] } = { nodes: [] };

export async function GET() {
  try {
    const dataPath = path.join(DATA_DIR, 'knowledge-registry.json');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(dataPath);
    } catch {
      return NextResponse.json({ nodes: [], relationships: [] });
    }

    if (stat.mtimeMs !== cachedMtimeMs) {
      const fileContents = fs.readFileSync(dataPath, 'utf8');
      let entities = JSON.parse(fileContents);
      if (Array.isArray(entities)) {
        entities = entities.map((e) => ({ ...e, class: e.class || e.type }));
      }
      cachedPayload = { nodes: Array.isArray(entities) ? entities : [] };
      cachedMtimeMs = stat.mtimeMs;
    }

    return NextResponse.json(cachedPayload);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
