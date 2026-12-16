/** Bidirectional audio timestamps. Display precision is milliseconds, with at least two decimal places. */
export function formatAudioTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const ms = Math.round(seconds * 1000);
  const minutes = Math.floor(ms / 60000);
  const wholeSeconds = Math.floor(ms / 1000) % 60;
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0$/, '');
  return String(minutes).padStart(2, '0') + ':' + String(wholeSeconds).padStart(2, '0') + '.' + fraction;
}

export function parseAudioTimestamp(text: string): number | null {
  const match = /^(\d+):([0-5]?\d)(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!match) return null;
  const ms = Number(match[1]) * 60000 + Number(match[2]) * 1000 +
    Number((match[3] || '').padEnd(3, '0'));
  return Number.isSafeInteger(ms) ? ms / 1000 : null;
}

export function validAudioTimestamp(value: number | null, min: number, max = Infinity): value is number {
  return value !== null && Number.isFinite(value) && value >= min && value <= max;
}
