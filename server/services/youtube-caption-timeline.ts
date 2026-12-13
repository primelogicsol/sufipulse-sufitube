/** Convert song-relative SubRip cues to the approved complete A+B+C video timeline. */
export function offsetYouTubeSrt(source: string, introSeconds: number, songSeconds: number, videoSeconds: number): string {
  const ms = (n: number) => Math.round(n * 1000);
  if (![introSeconds, songSeconds, videoSeconds].every(Number.isFinite) ||
      introSeconds < 0 || songSeconds <= 0 || videoSeconds < introSeconds + songSeconds - 0.05) {
    throw Error('CAPTION_RENDER_TIMELINE_INVALID');
  }
  const offset = ms(introSeconds);
  const parse = (s: string) => {
    const match = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(s);
    if (!match) throw Error('CAPTION_TIMESTAMP_INVALID');
    const [, h, m, sec, milli] = match;
    return ((Number(h)*60 + Number(m))*60 + Number(sec))*1000 + Number(milli);
  };
  const format = (n: number) => {
    const pad = (v: number, width = 2) => String(v).padStart(width, '0');
    return pad(Math.floor(n/3600000)) + ':' + pad(Math.floor(n/60000)%60) + ':' +
      pad(Math.floor(n/1000)%60) + ',' + pad(n%1000, 3);
  };
  const blocks = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/);
  let previousEnd = 0;
  return blocks.map((block, i) => {
    const [index, time, ...lines] = block.split('\n');
    const match = /^(\d{2,}:[0-5]\d:[0-5]\d,\d{3}) --> (\d{2,}:[0-5]\d:[0-5]\d,\d{3})$/.exec(time || '');
    if (index.trim() !== String(i+1) || !match || !lines.join('').trim()) throw Error('CAPTION_CUE_INVALID');
    const start = parse(match[1]), end = parse(match[2]);
    if (start < previousEnd || end <= start || end > ms(songSeconds) || end + offset > ms(videoSeconds)) {
      throw Error('CAPTION_CUE_OUTSIDE_SONG_OR_OVERLAPPING');
    }
    previousEnd = end;
    return [index, format(start + offset) + ' --> ' + format(end + offset), ...lines].join('\n');
  }).join('\n\n') + '\n';
}
