/**
 * server/integrations/suno-public-scraper.ts
 *
 * Scrapes public song metadata from Suno song pages (https://suno.com/song/[uuid]).
 * Uses a proper Next.js Flight (`self.__next_f.push`) payload parser so lyrics are
 * extracted reliably regardless of formatting (Markdown `#` headings, Devanagari,
 * Urdu, Roman Urdu, plain text, or escaped newlines).
 */

export interface PublicSunoSongData {
  assetId: string;
  title?: string;
  durationSeconds: number;
  lyrics?: string;
  tags?: string;
  sourceUrl: string;
  imageUrl?: string;
}

/** Decode and concatenate all Next.js App Router Flight stream payloads from HTML. */
function extractNextFlightPayload(html: string): string {
  const chunks: string[] = [];
  const re = /self\.__next_f\.push\(\[\s*1\s*,\s*("(?:\\.|[^"\\])*")\s*\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const decoded = JSON.parse(m[1]);
      if (typeof decoded === 'string') chunks.push(decoded);
    } catch {
      // Ignore malformed chunk
    }
  }
  return chunks.join('');
}

/**
 * Parse Flight text rows of the form `<id>:T<hexByteLen>,<exact UTF-8 bytes>`.
 * Next.js encodes the length as UTF-8 byte count in hex, so we slice on a UTF-8 Buffer.
 */
function parseFlightTextChunks(flight: string): Map<string, string> {
  const textById = new Map<string, string>();
  if (!flight) return textById;

  const buf = Buffer.from(flight, 'utf8');
  const headerRe = /(?:^|\n)([0-9a-z]+):T([0-9a-f]+),/gi;
  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(flight)) !== null) {
    const id = m[1];
    const byteLen = parseInt(m[2], 16);
    if (!Number.isFinite(byteLen) || byteLen <= 0 || byteLen > 500_000) continue;
    const prefixBytes = Buffer.byteLength(flight.slice(0, m.index + m[0].length), 'utf8');
    if (prefixBytes + byteLen > buf.length) continue;
    const content = buf.subarray(prefixBytes, prefixBytes + byteLen).toString('utf8');
    textById.set(id, content);
  }
  return textById;
}

function cleanLyrics(raw: string): string {
  let lyrics = raw.replace(/\r\n/g, '\n').trim();
  // Strip any accidental trailing Flight metadata if fallback regex was used
  const artifactIndex = lyrics.search(/\n\d+:\s*\[|\{"prefetched"|<\/script>|\$L[a-z0-9]+/i);
  if (artifactIndex !== -1) {
    lyrics = lyrics.slice(0, artifactIndex).trim();
  }
  // Strip Markdown hard-break trailing backslashes (`\`) emitted by Suno's rich-text prompt serializer
  lyrics = lyrics
    .split('\n')
    .map((line) => line.replace(/\\+\s*$/, '').trimEnd())
    .join('\n')
    .trim();
  return lyrics;
}

function extractLyricsFromFlight(flight: string, assetId: string): string | undefined {
  if (!flight) return undefined;
  const textById = parseFlightTextChunks(flight);
  const assetPos = flight.indexOf(assetId);

  // 1. Resolve `"prompt":"$<id>"` or inline `"prompt":"..."` fields, preferring the one closest to assetId.
  const promptRe = /"prompt"\s*:\s*"((?:\\.|[^"\\])*)"/g;
  const candidates: Array<{ dist: number; text: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = promptRe.exec(flight)) !== null) {
    let val: string;
    try {
      val = JSON.parse(`"${m[1]}"`);
    } catch {
      val = m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
    if (!val || val === 'Prompt') continue;

    const dist = assetPos >= 0 ? Math.abs(m.index - assetPos) : m.index;
    if (/^\$[0-9a-z]+$/i.test(val)) {
      const refId = val.slice(1);
      const resolved = textById.get(refId);
      if (resolved && resolved.trim().length >= 10) {
        candidates.push({ dist, text: cleanLyrics(resolved) });
      }
    } else if (val.trim().length >= 25 && (/\n/.test(val) || val.trim().length >= 60)) {
      candidates.push({ dist, text: cleanLyrics(val) });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0].text;
  }

  // 2. Fallback: pick the largest multi-line Flight text chunk that looks like lyrics (not HTML/CSS/JSON).
  let best: string | undefined;
  for (const content of textById.values()) {
    const trimmed = cleanLyrics(content);
    if (trimmed.length < 30 || !trimmed.includes('\n')) continue;
    if (/^\s*[<{]|function\s*\(|@media|<!doctype/i.test(trimmed)) continue;
    if (!best || trimmed.length > best.length) {
      best = trimmed;
    }
  }
  return best;
}

export async function scrapePublicSunoSong(sunoUrlOrId: string): Promise<PublicSunoSongData | null> {
  const uuidMatch = sunoUrlOrId.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  if (!uuidMatch) return null;
  const assetId = uuidMatch[0].toLowerCase();
  const pageUrl = `https://suno.com/song/${assetId}`;

  try {
    const res = await fetch(pageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,ur;q=0.8,hi;q=0.7',
      },
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });

    if (!res.ok) {
      console.warn(`[suno-public-scraper] Failed to fetch Suno page: ${res.status}`);
      return null;
    }

    const html = await res.text();
    const flight = extractNextFlightPayload(html);

    // 1. Extract Duration (prefer decoded Flight payload, fallback to raw HTML)
    let durationSeconds = 30.0;
    const durMatch =
      flight.match(/"duration"\s*:\s*([0-9.]+)/i) ||
      html.match(/\\?"duration\\?"\s*:\s*([0-9.]+)/i);
    if (durMatch && durMatch[1]) {
      const parsed = parseFloat(durMatch[1]);
      if (parsed > 0) durationSeconds = parsed;
    }

    // 2. Extract Title
    let title: string | undefined;
    const ogTitleMatch =
      html.match(/property="og:title"\s+content="([^"]+)"/i) ||
      html.match(/name="twitter:title"\s+content="([^"]+)"/i);
    if (ogTitleMatch && ogTitleMatch[1] && !ogTitleMatch[1].toLowerCase().includes('suno')) {
      title = ogTitleMatch[1].trim();
    }

    // 3. Extract Tags
    let tags: string | undefined;
    const tagsMatch =
      flight.match(/"(?:display_tags|tags)"\s*:\s*"((?:\\.|[^"\\])*)"/i) ||
      html.match(/\\?"(?:display_tags|tags)\\?"\s*:\s*\\?"([^"\\]+)\\?"/i);
    if (tagsMatch && tagsMatch[1]) {
      tags = tagsMatch[1].trim();
    }

    // 4. Extract Prompt / Lyrics (Next.js Flight parser with raw HTML fallback)
    let lyrics = extractLyricsFromFlight(flight, assetId);
    if (!lyrics) {
      const legacyMatch = html.match(/\\?"prompt\\?"\s*:\s*\\?"((?:\\.|[^"\\]){25,})\\?"/i);
      if (legacyMatch && legacyMatch[1] && !legacyMatch[1].startsWith('$')) {
        lyrics = cleanLyrics(legacyMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'));
      }
    }

    // Only use a Markdown heading from lyrics as title if og:title wasn't present
    if (!title && lyrics) {
      const firstHeading = lyrics.match(/^#+\s*(.+)$/m);
      if (firstHeading && firstHeading[1]) {
        const candidate = firstHeading[1].trim();
        if (candidate.length > 2 && candidate.length < 120) {
          title = candidate;
        }
      }
    }

    // 5. Image URL
    let imageUrl: string | undefined;
    const imgMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
    if (imgMatch && imgMatch[1]) {
      imageUrl = imgMatch[1].trim();
    }

    return {
      assetId,
      title,
      durationSeconds,
      lyrics,
      tags,
      sourceUrl: pageUrl,
      imageUrl,
    };
  } catch (err: any) {
    console.error(`[suno-public-scraper] Error scraping ${pageUrl}:`, err.message);
    return null;
  }
}
