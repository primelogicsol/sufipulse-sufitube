'use client';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Play, Pause, Volume2, VolumeX, X, Headphones } from 'lucide-react';
import { FOREGROUND_EVENT, foregroundActive } from './foreground';

type Settings = { enabled: boolean; volume: number; version: string | null };

const PREF = 'sufipulse-atmosphere-pref';
const DONE = 'sufipulse-atmosphere-done';
const SUSPENDED = 'sufipulse-atmosphere-suspended';
const DEFAULT_VOLUME = 10;
const FADE_DURATION_MS = 3000;
const INELIGIBLE_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Dead',
  'Unidentified',
]);

const get = (key: string, session = false) => {
  try {
    return (session ? sessionStorage : localStorage).getItem(key);
  } catch {
    return null;
  }
};
const put = (key: string, value: string, session = false) => {
  try {
    (session ? sessionStorage : localStorage).setItem(key, value);
  } catch {}
};

const excluded = (p: string) =>
  /^\/(admin|user|login|register|forgot-password|reset-password|verify-email|applications|inquiries|contact|support|adopt-song|adoption-success|adoption-cancel|my-adoptions|unsubscribe|collaboration)(\/|$)/.test(
    p
  );

function setElementVolumeSafe(el: HTMLAudioElement, nextVolume: number) {
  try {
    el.volume = Math.max(0, Math.min(1, nextVolume));
  } catch {
    // Programmatic volume control is read-only on some iOS Safari devices; fail silently.
  }
}

export default function Atmosphere() {
  const pathname = usePathname() || '/';
  const allowed = !excluded(pathname);
  const ref = useRef<HTMLAudioElement>(null);

  const [settings, setSettings] = useState<Settings | null>(null);
  const [closed, setClosed] = useState(false);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(DEFAULT_VOLUME);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [status, setStatus] = useState('Touch to experience the sound of SufiPulse');
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [done, setDone] = useState(false);

  const tried = useRef(false);
  const lastSaved = useRef(0);
  const generation = useRef(0);
  const fadeRaf = useRef<number | null>(null);
  const volumeRef = useRef(DEFAULT_VOLUME);
  const mutedRef = useRef(false);

  volumeRef.current = volume;
  mutedRef.current = muted;

  function cancelFade() {
    if (fadeRaf.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(fadeRaf.current);
      fadeRaf.current = null;
    }
  }

  function startFadeIn(el: HTMLAudioElement, targetPercent: number, attemptId: number) {
    cancelFade();
    const targetScalar = Math.max(0, Math.min(1, targetPercent / 100));
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || targetScalar === 0) {
      setElementVolumeSafe(el, targetScalar);
      return;
    }

    setElementVolumeSafe(el, 0);
    const startedAt = performance.now();

    const step = (now: number) => {
      if (attemptId !== generation.current || el.paused) {
        fadeRaf.current = null;
        return;
      }
      const elapsed = now - startedAt;
      const progress = Math.min(1, elapsed / FADE_DURATION_MS);
      const currentTarget = Math.max(0, Math.min(1, volumeRef.current / 100));
      setElementVolumeSafe(el, currentTarget * progress);

      if (progress < 1) {
        fadeRaf.current = window.requestAnimationFrame(step);
      } else {
        fadeRaf.current = null;
      }
    };

    fadeRaf.current = window.requestAnimationFrame(step);
  }

  function savePosition() {
    const a = ref.current;
    if (a && settings?.version && a.currentTime > 0) {
      put('sufipulse-atmosphere-position:' + settings.version, String(a.currentTime), true);
    }
  }

  function pause(reason: string) {
    generation.current++;
    cancelFade();
    savePosition();
    ref.current?.pause();
    setPlaying(false);
    setStatus(reason);
  }

  function unload(reason: string) {
    pause(reason);
    const a = ref.current;
    if (a?.hasAttribute('src')) {
      a.removeAttribute('src');
      a.load();
    }
  }

  async function start(explicit = true, fadeIn = true) {
    const a = ref.current;
    if (!a || !settings?.enabled || !settings.version || !allowed || (!explicit && done) || closed) {
      return;
    }
    if (foregroundActive()) {
      setStatus('Paused for your selected media');
      return;
    }
    if (explicit) {
      tried.current = true;
      put(PREF, 'on');
      put(SUSPENDED, '0', true);
      if (done) {
        put(DONE, '0', true);
        put('sufipulse-atmosphere-position:' + settings.version, '0', true);
        lastSaved.current = 0;
        setDone(false);
        a.currentTime = 0;
      }
    }

    const attempt = ++generation.current;
    cancelFade();

    if (a.error) {
      a.removeAttribute('src');
      a.load();
    }
    if (!a.hasAttribute('src')) {
      a.src = '/api/public/atmosphere?v=' + encodeURIComponent(settings.version);
      const saved = Number(get('sufipulse-atmosphere-position:' + settings.version, true) || 0);
      if (Number.isFinite(saved) && saved > 0) {
        try {
          a.currentTime = saved;
        } catch {}
      }
    }

    a.muted = mutedRef.current;
    if (fadeIn && !mutedRef.current) {
      setElementVolumeSafe(a, 0);
    } else {
      setElementVolumeSafe(a, volumeRef.current / 100);
    }

    try {
      await a.play();
      if (attempt !== generation.current) return;
      if (foregroundActive() || !allowed) {
        a.pause();
        return;
      }
      setAutoplayBlocked(false);
      setPlaying(true);
      setStatus('Background audio playing');
      if (fadeIn && !mutedRef.current) {
        startFadeIn(a, volumeRef.current, attempt);
      } else {
        setElementVolumeSafe(a, volumeRef.current / 100);
      }
    } catch (error) {
      if (attempt === generation.current) {
        cancelFade();
        setPlaying(false);
        if (!explicit && (error as { name?: string })?.name === 'NotAllowedError') {
          setAutoplayBlocked(true);
          setStatus('Touch to experience the sound of SufiPulse');
        } else {
          setStatus('Touch to experience the sound of SufiPulse');
        }
      }
    }
  }

  useEffect(() => () => cancelFade(), []);

  useEffect(() => {
    if (!allowed || settings) return;
    const controller = new AbortController();
    const id = window.setTimeout(() => {
      fetch('/api/public/atmosphere', { signal: controller.signal, cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((s: Settings | null) => {
          if (!s) return;
          setSettings(s);
          setClosed(get(PREF) === 'closed');
          setMuted(get('sufipulse-atmosphere-muted') === '1');
          setDone(get(DONE, true) === '1');
          const stored = get('sufipulse-atmosphere-volume');
          const resolvedVol =
            stored !== null && Number.isFinite(Number(stored))
              ? Math.max(0, Math.min(100, Number(stored)))
              : typeof s.volume === 'number'
                ? Math.max(0, Math.min(100, s.volume))
                : DEFAULT_VOLUME;
          setVolume(resolvedVol);
        })
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(id);
      controller.abort();
    };
  }, [allowed, settings]);

  useEffect(() => {
    if (!allowed) {
      if (ref.current?.hasAttribute('src')) {
        put(SUSPENDED, '1', true);
        unload('Paused');
      }
      return;
    }
    const foregroundPause = () => {
      put(SUSPENDED, '1', true);
      setAutoplayBlocked(false);
      pause('Paused for your selected media');
    };
    const onPlay = (e: Event) => {
      const m = e.target;
      if (m instanceof HTMLMediaElement && m !== ref.current) foregroundPause();
    };
    const onForeground = (e: Event) => {
      if ((e as CustomEvent).detail === true) foregroundPause();
    };
    const onBlur = () => {
      if (
        document.activeElement instanceof HTMLIFrameElement &&
        /youtube(?:-nocookie)?\.com\/embed\//i.test(document.activeElement.src)
      ) {
        foregroundPause();
      }
    };
    document.addEventListener('play', onPlay, true);
    window.addEventListener(FOREGROUND_EVENT, onForeground);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('play', onPlay, true);
      window.removeEventListener(FOREGROUND_EVENT, onForeground);
      window.removeEventListener('blur', onBlur);
    };
  }, [allowed, settings]);

  useEffect(() => {
    window.addEventListener('pagehide', savePosition);
    return () => window.removeEventListener('pagehide', savePosition);
  }, [settings]);

  useEffect(() => {
    if (!allowed || !settings?.enabled || closed || done || tried.current) return;
    tried.current = true;
    const pref = get(PREF);
    if (pref !== 'off' && pref !== 'closed' && get(SUSPENDED, true) !== '1') {
      void start(false, true);
    } else {
      setStatus(pref === 'off' ? 'Paused by your preference' : 'Touch to experience the sound of SufiPulse');
    }
  }, [settings, allowed, closed, done]);

  // SIAAE: First eligible user interaction (click, mobile tap, or eligible keyboard key)
  // activates background playback with a 3-second fade-in while respecting manual pause
  // and avoiding activation when the user directly interacts with a competing media player.
  useEffect(() => {
    if (!autoplayBlocked || !allowed || closed || done || playing) return;

    const isCompetingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      if (
        target.closest(
          '[data-atmosphere-player],audio,video,iframe,#listening-room,[data-foreground-media]'
        )
      ) {
        return true;
      }
      const link = target.closest('a');
      if (link) {
        const href = link.getAttribute('href') || '';
        if (href.startsWith('/') && !href.startsWith('//') && excluded(href)) {
          return true;
        }
      }
      return false;
    };

    const activateFromPointer = (event: Event) => {
      if (!event.isTrusted || isCompetingTarget(event.target)) return;
      const pref = get(PREF);
      if (pref === 'off' || pref === 'closed' || get(SUSPENDED, true) === '1' || foregroundActive()) {
        return;
      }
      void start(false, true);
    };

    const activateFromKey = (event: KeyboardEvent) => {
      if (!event.isTrusted || INELIGIBLE_KEYS.has(event.key) || isCompetingTarget(event.target)) {
        return;
      }
      const pref = get(PREF);
      if (pref === 'off' || pref === 'closed' || get(SUSPENDED, true) === '1' || foregroundActive()) {
        return;
      }
      void start(false, true);
    };

    document.addEventListener('click', activateFromPointer, { passive: true });
    document.addEventListener('touchend', activateFromPointer, { passive: true });
    document.addEventListener('keydown', activateFromKey);
    return () => {
      document.removeEventListener('click', activateFromPointer);
      document.removeEventListener('touchend', activateFromPointer);
      document.removeEventListener('keydown', activateFromKey);
    };
  }, [autoplayBlocked, allowed, closed, done, playing, settings, volume, muted]);

  useEffect(() => {
    if (ref.current) {
      cancelFade();
      setElementVolumeSafe(ref.current, volume / 100);
      ref.current.muted = muted;
    }
  }, [volume, muted]);

  if (!settings?.enabled) return null;

  const button =
    '!m-0 !min-h-0 !w-auto rounded-full border border-white/15 p-2 !text-[#E8C77D] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white';

  return (
    <div
      hidden={!allowed}
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 z-40 max-w-[calc(100vw-1.5rem)] sm:right-5"
      aria-label="SufiPulse Dil Se Dil Tak"
      data-atmosphere-player=""
    >
      <audio
        ref={ref}
        data-atmosphere=""
        preload="none"
        onTimeUpdate={() => {
          const t = ref.current?.currentTime || 0;
          if (Math.abs(t - lastSaved.current) >= 5) {
            lastSaved.current = t;
            savePosition();
          }
        }}
        onPlaying={() => {
          if (foregroundActive()) {
            pause('Paused for your selected media');
            return;
          }
          setAutoplayBlocked(false);
          setPlaying(true);
          setStatus('Background audio playing');
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          put(DONE, '1', true);
          setDone(true);
          unload('Soundtrack complete. Replay anytime.');
          if (settings.version) put('sufipulse-atmosphere-position:' + settings.version, '0', true);
          lastSaved.current = 0;
        }}
        onError={() => {
          if (ref.current?.hasAttribute('src')) {
            cancelFade();
            setPlaying(false);
            setStatus('Audio unavailable. Press play to retry');
          }
        }}
      />
      {closed ? (
        <button
          type="button"
          className="!m-0 !min-h-0 !w-auto rounded-full border border-[#E8C77D]/50 bg-[#0B111E] !p-3 !text-[#E8C77D] shadow-lg"
          aria-label="Reopen SufiPulse Dil Se Dil Tak"
          onClick={() => {
            setClosed(false);
            put(PREF, 'off');
            setStatus('Paused by your preference');
          }}
        >
          <Headphones size={20} />
        </button>
      ) : (
        <section className="w-[350px] max-w-full rounded-xl border border-[#E8C77D]/40 bg-[#0B111E] p-2 text-white shadow-xl">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              className="!m-0 !min-h-0 !w-auto rounded-full bg-[#E8C77D] !p-2.5 sm:!p-3 !text-[#0B111E]"
              aria-label={
                playing ? 'Pause background audio' : done ? 'Replay background audio' : 'Play background audio'
              }
              onClick={() => {
                if (playing) {
                  put(PREF, 'off');
                  setAutoplayBlocked(false);
                  pause('Paused by your preference');
                } else {
                  void start(true, true);
                }
              }}
            >
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <div className="min-w-0 flex-1">
              <p className="!m-0 whitespace-nowrap text-[12px] sm:text-[13px] font-semibold !text-[#E8C77D]">
                SufiPulse | Dil Se Dil Tak
              </p>
              <div className="flex flex-wrap items-center gap-x-2">
                <p role="status" className="!m-0 text-[10px] leading-tight !text-slate-300">
                  {done
                    ? 'Soundtrack complete. Replay anytime.'
                    : muted && playing
                      ? 'Background audio muted'
                      : status}
                </p>
                <button
                  type="button"
                  aria-label="Adjust background audio volume"
                  aria-expanded={volumeOpen}
                  aria-controls="atmosphere-volume"
                  onClick={() => setVolumeOpen(!volumeOpen)}
                  className="!m-0 !min-h-0 !w-auto !p-0 text-[10px] leading-tight !text-[#E8C77D] underline-offset-2 hover:underline"
                >
                  {volume}%
                </button>
              </div>
            </div>
            <button
              type="button"
              className={button}
              aria-label={muted ? 'Unmute background audio' : 'Mute background audio'}
              onClick={() => {
                setMuted(!muted);
                put('sufipulse-atmosphere-muted', muted ? '0' : '1');
              }}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <button
              type="button"
              className={button}
              aria-label="Close background audio"
              onClick={() => {
                put(PREF, 'closed');
                setAutoplayBlocked(false);
                setVolumeOpen(false);
                unload('Closed');
                setClosed(true);
              }}
            >
              <X size={16} />
            </button>
          </div>
          {volumeOpen && (
            <div
              id="atmosphere-volume"
              role="group"
              aria-label="Volume adjustment"
              className="mt-2 border-t border-white/10 pt-2 text-[11px] text-slate-300"
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0,1fr) 36px',
                alignItems: 'center',
                columnGap: '12px',
              }}
            >
              <span className="!m-0 whitespace-nowrap !text-[11px] !leading-none">Volume</span>
              <input
                aria-label="Background audio volume"
                className="!m-0 !p-0 !h-5 !w-full min-w-0 self-center accent-[#E8C77D]"
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={(e) => {
                  setVolume(Number(e.target.value));
                  put('sufipulse-atmosphere-volume', e.target.value);
                }}
              />
              <span className="!m-0 whitespace-nowrap text-right tabular-nums !text-[11px] !leading-none">
                {volume}%
              </span>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
