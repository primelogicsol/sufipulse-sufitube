"use client";

import { useEffect, useRef, useState } from "react";
import { trackEvent } from "@/app/lib/analytics";
import { reportForeground } from "@/app/components/media/foreground";

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

interface SufiPulsePlayerProps {
  youtubeId: string;
  releaseId: string;
}

function emitPlaybackTelemetry(payload: Record<string, any>) {
  try {
    const body = JSON.stringify(payload);
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      navigator.sendBeacon("/api/public/discovery-telemetry", blob);
      return;
    }
    fetch("/api/public/discovery-telemetry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export default function SufiPulsePlayer({
  youtubeId,
  releaseId,
}: SufiPulsePlayerProps) {
  const playerRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeYoutubeIdRef = useRef<string>(youtubeId);
  const loggedPlayVideosRef = useRef<Set<string>>(new Set());
  const milestonesFiredRef = useRef<Set<string>>(new Set());
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  
  const [continuousPlay, setContinuousPlay] = useState(false);
  const [nextRelease, setNextRelease] = useState<any>(null);
  const [apiReady, setApiReady] = useState(false);

  const stopProgressPolling = () => {
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  };

  useEffect(() => {
    activeYoutubeIdRef.current = youtubeId;
  }, [youtubeId]);

  useEffect(() => {
    const saved = localStorage.getItem("sufipulse-continuous-play");
    setContinuousPlay(saved === "true");
  }, []);

  useEffect(() => {
    fetch(`/api/releases/${releaseId}/next-up`)
      .then((r) => r.json())
      .then(setNextRelease)
      .catch(console.error);
  }, [releaseId]);

  useEffect(() => {
    let disposed = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    const createPlayer = () => {
      if (disposed) return;
      setApiReady(true);
      if (!containerRef.current) return;
      
      // We must render into a child div because YT.Player replaces the element entirely
      const el = document.createElement("div");
      el.id = `sufipulse-player-${youtubeId}`;
      containerRef.current.innerHTML = "";
      containerRef.current.appendChild(el);

      playerRef.current = new window.YT.Player(el.id, {
        videoId: youtubeId,
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: 0,
          rel: 0,
          playsinline: 1,
          controls: 1,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (ev: any) => {
            try {
              const iframe = ev?.target?.getIframe?.() as HTMLIFrameElement | undefined;
              if (iframe) {
                iframe.referrerPolicy = "strict-origin-when-cross-origin";
              }
            } catch {}
          },
          onStateChange: (event: any) => { if (!disposed) void handleStateChange(event); },
        },
      });
    };

    if (window.YT?.Player) {
      createPlayer();
      return () => { disposed = true; reportForeground(playerRef, false); stopProgressPolling(); playerRef.current?.destroy?.(); };
    }

    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );

    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      document.body.appendChild(script);
      
      window.onYouTubeIframeAPIReady = createPlayer;
    } else {
      // If script exists but YT not ready, we have to poll or rely on another mechanism.
      // Usually onYouTubeIframeAPIReady might have fired already if script is loaded.
      // We'll use an interval fallback in case it's mid-load.
      interval = setInterval(() => {
        if (window.YT?.Player) {
          if (interval) clearInterval(interval);
          createPlayer();
        }
      }, 100);
      // Common cleanup below also clears the foreground state.
    }

    return () => {
      disposed = true;
      if (interval) clearInterval(interval);
      reportForeground(playerRef, false);
      stopProgressPolling();
      playerRef.current?.destroy?.();
    };
  }, [youtubeId]);

  async function handleStateChange(event: any) {
    reportForeground(playerRef, event.data === 1 || event.data === 3);
    const currentVideoId = activeYoutubeIdRef.current || youtubeId;
    const currentPath = typeof window !== "undefined" ? window.location.pathname : "/";
    const slugMatch = currentPath.match(/^\/release-detail\/([^/]+)/);
    const releaseSlug = slugMatch ? decodeURIComponent(slugMatch[1]) : undefined;

    if (event.data === window.YT?.PlayerState?.PLAYING) {
      if ( !currentPath.startsWith("/admin") && !loggedPlayVideosRef.current.has(currentVideoId)) {
        loggedPlayVideosRef.current.add(currentVideoId);
        emitPlaybackTelemetry({
          eventType: "embedded_video_play",
          path: currentPath,
          releaseSlug,
          youtubeId: currentVideoId,
        });
        trackEvent("Embedded_Video_Play", { youtubeId: currentVideoId, releaseSlug: releaseSlug || releaseId });
      }

      if (!progressTimerRef.current) {
        progressTimerRef.current = setInterval(() => {
          try {
            const p = playerRef.current;
            const dur = Number(p?.getDuration?.() || 0);
            const cur = Number(p?.getCurrentTime?.() || 0);
            if (dur <= 0) return;
            const pct = (cur / dur) * 100;
            for (const milestone of [25, 50, 70] as const) {
              const key = `${currentVideoId}:${milestone}`;
              if (pct >= milestone && !milestonesFiredRef.current.has(key)) {
                milestonesFiredRef.current.add(key);
                trackEvent(`Video_${milestone}`, { youtubeId: currentVideoId, releaseSlug: releaseSlug || releaseId });
              }
            }
          } catch {}
        }, 1500);
      }
      return;
    }

    if (
      event.data === window.YT?.PlayerState?.PAUSED ||
      event.data === window.YT?.PlayerState?.BUFFERING ||
      event.data === window.YT?.PlayerState?.CUED
    ) {
      stopProgressPolling();
      return;
    }

    if (event.data !== window.YT?.PlayerState?.ENDED) return;
    stopProgressPolling();

    if (!continuousPlay) return;

    const response = await fetch(
      `/api/releases/${releaseId}/next-up?reason=ended`
    );

    const next = await response.json();

    if (!next?.youtubeId) return;

    // Keep playback inside the same visible YouTube player.
    activeYoutubeIdRef.current = next.youtubeId;
    playerRef.current.loadVideoById(next.youtubeId);

    setNextRelease(next);

    // Update URL to match current playing
    window.history.replaceState(
      {},
      "",
      `/release-detail/${next.slug}`
    );
  }

  function toggleContinuousPlay() {
    const value = !continuousPlay;
    setContinuousPlay(value);
    localStorage.setItem("sufipulse-continuous-play", String(value));
  }

  return (
    <div className="w-full h-full relative">
      {/* YT.Player mount point — fills the outer aspect-video container completely */}
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full border-0 bg-black"
      />

      {/* Continuous SufiPulse — absolute overlay, top-right, visible on hover */}
      <div className="absolute top-4 right-4 z-10 flex items-center space-x-2 bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-neutral-700/50 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
        <label className="flex items-center space-x-2 cursor-pointer text-xs font-medium text-neutral-200 pointer-events-auto">
          <input
            type="checkbox"
            className="accent-primary-500 w-3.5 h-3.5 rounded-sm"
            checked={continuousPlay}
            onChange={toggleContinuousPlay}
          />
          <span>Continuous SufiPulse</span>
        </label>
      </div>
    </div>
  );
}
