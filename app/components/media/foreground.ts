export const FOREGROUND_EVENT = 'sufipulse:foreground-media';
const active = new Set<object>();
export function reportForeground(source: object, playing: boolean) {
  if (playing) active.add(source); else active.delete(source);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FOREGROUND_EVENT,{detail:playing}));
}
export function foregroundActive() {
  if (active.size) return true;
  return typeof document !== 'undefined' && Array.from(document.querySelectorAll<HTMLMediaElement>('audio:not([data-atmosphere]),video')).some(m=>!m.paused&&!m.ended);
}
