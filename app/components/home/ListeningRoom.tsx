'use client';

import { flushSync } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState, useEffect } from 'react';
import SufiWaveVisualizer from '@/app/(public)/sufiwave/SufiWaveVisualizer';
import {
  AudioLines,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  ArrowUpRight,
  Disc3,
  Headphones,
} from 'lucide-react';
import styles from './ListeningRoom.module.css';

type Track = { slug: string; title: string; artist?: string; duration: number };

const clock = (n: number) =>
  Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
const stream = (track: Track) =>
  '/api/public/sufiwave/play?track=' + encodeURIComponent(track.slug);

export function ListeningRoom({
  tracks,
  failed,
}: {
  tracks: Track[];
  failed: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [error, setError] = useState(false);

  const current = tracks[index] || tracks[0];

  function play(i: number) {
    const a = ref.current;
    if (!a) return;
    if (i === index && !a.paused) {
      a.pause();
      return;
    }
    setError(false);
    if (i !== index || a.error) {
      flushSync(() => {
        setIndex(i);
        setElapsed(0);
        setPlaying(false);
      });
      if (a.error) a.load();
    }
    void a.play().catch((e) => {
      if (e.name !== 'AbortError') setError(true);
    });
  }

  const Toggle = playing ? Pause : Play;
  const statusLabel = error
    ? 'Audio Unavailable'
    : playing
      ? 'Now Playing'
      : elapsed > 0
        ? 'Paused'
        : 'Selected Track';

  return (
    <section
      id="listening-room"
      aria-labelledby="room-title"
      className={styles.sectionOuter}
    >
      <div className={styles.shell}>
        <Image
          src="/banner8.png"
          alt=""
          fill
          quality={85}
          sizes="(max-width: 1280px) 100vw, 1280px"
          className={styles.studio}
        />
        <div className={styles.topEdgeGlow} aria-hidden="true" />
        <div className={styles.ambientOrb} aria-hidden="true" />

        <div className={styles.grid}>
          {/* Left Column: Branding, Selected Track & Contained Glass Player, Intentional CTAs */}
          <div className={styles.leftCol}>
            <div className={styles.eyebrowRow}>
              <span className={styles.eyebrowBadge}>
                <AudioLines size={15} aria-hidden="true" />
                <span>Sur Se Rooh Tak</span>
              </span>
              <span className={styles.suiteTag}>
                <Headphones size={13} aria-hidden="true" />
                <span>On-Demand Audio Suite</span>
              </span>
            </div>

            <h2 id="room-title" className={styles.heading}>
              SufiWave Listening Room
            </h2>
            <p className={styles.lead}>
              Step inside an intimate listening suite for original Sufi
              recordings, sacred Kalam and contemplative studio masters.
            </p>

            {current ? (
              <>
                <div className={styles.playerCard}>
                  <audio
                    ref={ref}
                    preload="metadata"
                    src={stream(current)}
                    muted={muted}
                    onPlaying={() => {
                      setPlaying(true);
                      setError(false);
                    }}
                    onPause={() => setPlaying(false)}
                    onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
                    onEnded={() => {
                      setPlaying(false);
                      setElapsed(0);
                      if (ref.current) ref.current.currentTime = 0;
                    }}
                    onError={() => {
                      setPlaying(false);
                      setError(true);
                    }}
                  />

                  <div className={styles.playerMetaTop}>
                    <span
                      className={`${styles.statusPill} ${playing ? styles.statusActive : ''}`}
                    >
                      <span className={styles.statusDot} aria-hidden="true" />
                      {statusLabel}
                    </span>
                    <span className={styles.trackPosition}>
                      Track {String(index + 1).padStart(2, '0')} /{' '}
                      {String(tracks.length).padStart(2, '0')}
                    </span>
                  </div>

                  <div aria-live="polite" className={styles.nowPlayingInfo}>
                    <div className={styles.discBadge} aria-hidden="true">
                      <Disc3
                        size={22}
                        className={playing ? styles.discSpin : undefined}
                      />
                    </div>
                    <div className={styles.trackTitles}>
                      <h3 className={styles.trackTitle}>{current.title}</h3>
                    </div>
                  </div>

                  {error && (
                    <div role="alert" className={styles.errorBanner}>
                      Audio unavailable. Press play to retry.
                    </div>
                  )}

                  <div className={styles.timeline}>
                    <span>{clock(elapsed)}</span>
                    <input
                      aria-label="Seek"
                      type="range"
                      min={0}
                      step={0.1}
                      max={current.duration || 1}
                      value={Math.min(elapsed, current.duration || 1)}
                      aria-valuetext={
                        clock(elapsed) + ' of ' + clock(current.duration)
                      }
                      onChange={(e) => {
                        if (ref.current)
                          ref.current.currentTime = +e.target.value;
                        setElapsed(+e.target.value);
                      }}
                    />
                    <span>{clock(current.duration)}</span>
                  </div>

                  <div className={styles.controls}>
                    <div className={styles.transportGroup}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label="Previous track"
                        onClick={() =>
                          play((index + tracks.length - 1) % tracks.length)
                        }
                      >
                        <SkipBack size={18} />
                      </button>
                      <button
                        type="button"
                        className={styles.playBtn}
                        aria-label={playing ? 'Pause' : 'Play'}
                        onClick={() => play(index)}
                      >
                        <Toggle size={20} fill="currentColor" />
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label="Next track"
                        onClick={() => play((index + 1) % tracks.length)}
                      >
                        <SkipForward size={18} />
                      </button>
                    </div>

                    <div className={styles.wave} aria-hidden="true">
                      <SufiWaveVisualizer audioRef={ref} trackKey="homepage" />
                    </div>

                    <div className={styles.volumeGroup}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={muted ? 'Unmute' : 'Mute'}
                        onClick={() => {
                          if (muted && !volume) {
                            setVolume(1);
                            if (ref.current) ref.current.volume = 1;
                          }
                          setMuted(!muted);
                        }}
                      >
                        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                      </button>
                      <input
                        aria-label="Volume"
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          const v = +e.target.value;
                          setVolume(v);
                          setMuted(!v);
                          if (ref.current) ref.current.volume = v;
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className={styles.ctaRow}>
                  <Link
                    href="/sufiwave"
                    className={styles.primaryCta}
                    aria-label="Explore SufiWave"
                  >
                    <span>Explore SufiWave</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </Link>
                  <Link
                    href={
                      '/sufiwave?track=' + encodeURIComponent(current.slug)
                    }
                    className={styles.secondaryCta}
                  >
                    <span>Open Track &amp; Lyrics</span>
                  </Link>
                </div>
              </>
            ) : (
              <>
                <div className={styles.emptyCard}>
                  <div className={styles.playerMetaTop}>
                    <span className={styles.statusPill}>
                      <span className={styles.statusDot} aria-hidden="true" />
                      {failed ? 'Catalogue Offline' : 'Awaiting Audio Release'}
                    </span>
                    <span className={styles.trackPosition}>Studio Suite</span>
                  </div>
                  <p className={styles.emptyText}>
                    {failed
                      ? 'The audio catalogue is temporarily unavailable.'
                      : 'Public audio releases will appear here as soon as studio masters are cleared for SufiWave streaming.'}
                  </p>
                </div>
                <div className={styles.ctaRow}>
                  <Link
                    href="/sufiwave"
                    className={styles.primaryCta}
                    aria-label="Explore SufiWave"
                  >
                    <span>Explore SufiWave</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </Link>
                </div>
              </>
            )}
          </div>

          {/* Right Column: Elevated Track List Side Panel */}
          <aside className={styles.queuePanel} aria-label="Track List">
            <div>
              <div className={styles.queueHeader}>
                <div>
                  <div className={styles.queueEyebrow}>Track List</div>
                  <p className={styles.queueSub}>
                    {current
                      ? 'Curated studio recordings ready for instant playback'
                      : 'Governed studio masters & multilingual lyric editions'}
                  </p>
                </div>
                <span className={styles.queueCountBadge}>
                  {String(tracks.length).padStart(2, '0')}{' '}
                  {tracks.length === 1 ? 'Track' : 'Tracks'}
                </span>
              </div>

              {current ? (
                <div className={styles.queueList}>
                  {tracks.map((t, i) => {
                    const active = i === index;
                    const Icon = active && playing ? Pause : Play;
                    return (
                      <button
                        type="button"
                        key={t.slug}
                        className={styles.trackBtn}
                        aria-current={active ? 'true' : undefined}
                        aria-label={
                          (active && playing ? 'Pause ' : 'Play ') + t.title
                        }
                        onClick={() => play(i)}
                      >
                        <span className={styles.trackIndex}>
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={styles.trackPlayBadge}
                          aria-hidden="true"
                        >
                          <Icon
                            size={13}
                            fill={active ? 'currentColor' : 'none'}
                          />
                        </span>
                        <span className={styles.trackMeta}>
                          <span className={styles.trackItemTitle}>
                            {t.title}
                          </span>
                        </span>
                        <time className={styles.trackDuration}>
                          {clock(t.duration)}
                        </time>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.queueEmptyStage}>
                  <p className={styles.queueEmptyTitle}>
                    {failed
                      ? 'Unable to load the live track queue right now.'
                      : 'Next authorized SufiWave studio masters are being prepared.'}
                  </p>
                  <p className={styles.queueEmptySub}>
                    Approved recordings with synchronized Urdu, Roman Urdu,
                    Devanagari and English lyrics appear here automatically upon
                    publication.
                  </p>
                </div>
              )}
            </div>

            <div className={styles.queueFooter}>
              <span>SufiPulse Studio USA · Mastered Audio</span>
              <Link
                href="/sufiwave#wave-catalogue"
                className={styles.queueFooterLink}
              >
                Full Catalogue &rarr;
              </Link>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

export function ReleaseClock({ date }: { date: string }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((Date.parse(date) - now) / 1000);
  if (!now || !(seconds > 0) || !/T.*(Z|[+-]\d\d:?\d\d)$/i.test(date))
    return null;
  return (
    <p role="timer" className="mb-5 text-center text-amber-200 tabular-nums">
      Premieres in {Math.floor(seconds / 86400)}d{' '}
      {Math.floor(seconds / 3600) % 24}h {Math.floor(seconds / 60) % 60}m{' '}
      {seconds % 60}s
    </p>
  );
}
