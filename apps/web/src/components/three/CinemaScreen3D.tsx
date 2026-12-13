'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import Hls from 'hls.js';
import { VideoState } from '@luma/shared';
import { AlertCircle, ExternalLink, Radio, Volume2, VolumeX } from 'lucide-react';
import {
  computeSyncedTime,
  getYouTubeErrorMessage,
  loadYouTubeIframeApi,
  YTPlayerInstance,
} from '@/lib/video/youtubeApi';
import { useFourDStore } from '@/stores/useFourDStore';

interface CinemaScreen3DProps {
  position: [number, number, number];
  width: number;
  height: number;
  video: VideoState | null;
  accentColor: string;
  screenVolume?: number;
  interactiveHtml?: boolean;
  suspended?: boolean;
  screenShareStream?: MediaStream | null;
  isLocalScreenSharer?: boolean;
  canControlVideo?: boolean;
  onPlayerSyncAction?: (payload: {
    action: 'play' | 'pause' | 'seek' | 'rate';
    currentTime?: number;
    playbackRate?: number;
  }) => void;
  onVideoEnded?: () => void;
}

export function CinemaScreen3D({
  position,
  width,
  height,
  video,
  accentColor,
  screenVolume = 0.8,
  interactiveHtml = false,
  suspended = false,
  screenShareStream = null,
  isLocalScreenSharer = false,
  canControlVideo = true,
  onPlayerSyncAction,
  onVideoEnded,
}: CinemaScreen3DProps) {
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [useHtmlVideoFallback, setUseHtmlVideoFallback] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [ytError, setYtError] = useState<string | null>(null);
  const [mutedPrompt, setMutedPrompt] = useState(false);
  const [ytContainerEl, setYtContainerEl] = useState<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const suppressSyncUntilRef = useRef(0);
  const latestVideoRef = useRef<VideoState | null>(video);
  const canControlRef = useRef(canControlVideo);
  const syncActionRef = useRef(onPlayerSyncAction);

  latestVideoRef.current = video;
  canControlRef.current = canControlVideo;
  syncActionRef.current = onPlayerSyncAction;

  // Standby procedural canvas texture when no video is playing
  const standbyTexture = useMemo(() => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 1280, 720);
      grad.addColorStop(0, '#090A10');
      grad.addColorStop(0.5, '#111420');
      grad.addColorStop(1, '#090A10');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1280, 720);

      ctx.strokeStyle = 'rgba(124, 92, 255, 0.25)';
      ctx.lineWidth = 2;
      ctx.strokeRect(48, 48, 1184, 624);

      ctx.fillStyle = '#F3F4F6';
      ctx.font = '600 54px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('LUMA 4D CINEMA', 640, 325);

      ctx.fillStyle = '#9CA3AF';
      ctx.font = '400 24px system-ui, sans-serif';
      ctx.fillText(
        'Video açıldığında su, rüzgar, ateş, kar ve sarsıntı efektleri 4D olarak yaşatılır.',
        640,
        385,
      );
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  const hasScreenShare = !suspended && Boolean(screenShareStream);

  // Live Screen / Tab Share VideoTexture (never recreate element on volume changes!)
  useEffect(() => {
    if (!hasScreenShare || !screenShareStream) return;
    const el = document.createElement('video');
    el.playsInline = true;
    el.autoplay = true;
    el.muted = isLocalScreenSharer;
    el.volume = Math.max(0, Math.min(1, screenVolume));
    el.srcObject = screenShareStream;
    el.play().catch(() => {
      el.muted = true;
      setMutedPrompt(true);
      el.play().catch(() => {});
    });
    setVideoEl(el);
    return () => {
      el.pause();
      el.srcObject = null;
      setVideoEl(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasScreenShare, screenShareStream, isLocalScreenSharer]);

  // Smoothly update volume without tearing down the active WebRTC video/audio element
  useEffect(() => {
    if (!videoEl || !hasScreenShare) return;
    videoEl.volume = Math.max(0, Math.min(1, screenVolume));
    if (screenVolume > 0 && !isLocalScreenSharer && !mutedPrompt) {
      videoEl.muted = false;
    }
  }, [videoEl, hasScreenShare, screenVolume, isLocalScreenSharer, mutedPrompt]);

  // Native/HLS video element lifecycle for MP4, HLS, IPTV
  const isNativeOrHls =
    !suspended &&
    !hasScreenShare &&
    Boolean(video?.url) &&
    (video?.sourceType === 'mp4' ||
      video?.sourceType === 'hls' ||
      video?.sourceType === 'iptv');

  useEffect(() => {
    if (hasScreenShare) return;
    setStreamError(null);
    setUseHtmlVideoFallback(false);

    if (!isNativeOrHls || !video?.url) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setVideoEl(null);
      return;
    }

    const el = document.createElement('video');
    el.crossOrigin = 'anonymous';
    el.playsInline = true;
    el.preload = 'auto';
    el.volume = Math.max(0, Math.min(1, screenVolume));

    const handleEnded = () => {
      onVideoEnded?.();
    };
    const handleError = () => {
      // Retry without crossOrigin inside Html overlay if CORS failed
      if (el.crossOrigin) {
        setUseHtmlVideoFallback(true);
      } else {
        setStreamError('Video akışı yüklenemedi veya kaynak erişime kapalı.');
      }
    };

    el.addEventListener('ended', handleEnded);
    el.addEventListener('error', handleError);

    const isHlsSource =
      video.sourceType === 'hls' ||
      video.sourceType === 'iptv' ||
      video.url.toLowerCase().includes('.m3u8');

    if (isHlsSource && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: Boolean(video.isLive),
        backBufferLength: 30,
      });
      hlsRef.current = hls;
      hls.loadSource(video.url);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            // Try HTML fallback without CORS tainting or recover
            setUseHtmlVideoFallback(true);
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setStreamError('Canlı akış bağlantısı kesildi.');
          }
        }
      });
    } else {
      el.src = video.url;
    }

    setVideoEl(el);

    return () => {
      el.removeEventListener('ended', handleEnded);
      el.removeEventListener('error', handleError);
      el.pause();
      el.src = '';
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNativeOrHls, video?.url, video?.sourceType]);

  // Synchronize playback state for native/HLS video
  useEffect(() => {
    if (!videoEl || !video || !isNativeOrHls) return;
    videoEl.volume = Math.max(0, Math.min(1, screenVolume));
    if (!video.isLive && Number.isFinite(video.playbackRate)) {
      videoEl.playbackRate = video.playbackRate;
    }

    const now = Date.now();
    const expectedTime = video.isPlaying
      ? video.currentTime + Math.max(0, (now - video.updatedAt) / 1000) * video.playbackRate
      : video.currentTime;

    if (!video.isLive && Math.abs((videoEl.currentTime || 0) - expectedTime) > 1.4) {
      try {
        videoEl.currentTime = expectedTime;
      } catch {
        // ignore before metadata
      }
    }

    if (video.isPlaying) {
      videoEl.play().catch(() => {
        videoEl.muted = true;
        setMutedPrompt(true);
        videoEl.play().catch(() => {});
      });
    } else {
      videoEl.pause();
    }
  }, [
    videoEl,
    video,
    isNativeOrHls,
    screenVolume,
  ]);

  const videoTexture = useMemo(() => {
    if (!videoEl || useHtmlVideoFallback) return null;
    const tex = new THREE.VideoTexture(videoEl);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [videoEl, useHtmlVideoFallback]);

  // Real-time pixel + color + motion analyzer for MP4 / HLS / Extension Tab Streams
  useEffect(() => {
    if (!videoEl || suspended) return;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 10;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    let prevLuma = 0;
    let prevPixels: Uint8ClampedArray | null = null;
    let lightningDecay = 0;

    const timer = window.setInterval(() => {
      const store = useFourDStore.getState();
      if (!store.enabled) return;
      if (store.manualOverride && Date.now() < store.manualUntil) return;
      if (videoEl.paused || videoEl.readyState < 2) return;

      try {
        ctx.drawImage(videoEl, 0, 0, 16, 10);
        const data = ctx.getImageData(0, 0, 16, 10).data;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let blueCount = 0;
        let fireCount = 0;
        let snowCount = 0;
        let motionSum = 0;
        const pxCount = data.length / 4;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          sumR += r;
          sumG += g;
          sumB += b;

          if (b > r * 1.24 && b > 80 && g > 55) blueCount++;
          if (r > b * 1.45 && r > 125 && g < 210) fireCount++;
          if (r > 180 && g > 185 && b > 190) snowCount++;

          if (prevPixels) {
            motionSum +=
              (Math.abs(r - prevPixels[i]) +
                Math.abs(g - prevPixels[i + 1]) +
                Math.abs(b - prevPixels[i + 2])) /
              765;
          }
        }
        prevPixels = new Uint8ClampedArray(data);

        const avgR = Math.round(sumR / pxCount);
        const avgG = Math.round(sumG / pxCount);
        const avgB = Math.round(sumB / pxCount);
        const luma = (avgR * 0.299 + avgG * 0.587 + avgB * 0.114) / 255;
        const deltaLuma = luma - prevLuma;
        prevLuma = luma;

        const motion = Math.min(1, (motionSum / pxCount) * 4.5);
        const waterRatio = blueCount / pxCount;
        const fireRatio = fireCount / pxCount;
        const snowRatio = snowCount / pxCount;

        if (deltaLuma > 0.24) lightningDecay = 1;
        else lightningDecay = Math.max(0, lightningDecay - 0.35);

        const water = waterRatio > 0.28 ? Math.min(1, waterRatio * 1.45) : 0;
        const rain = waterRatio > 0.24 && luma < 0.42 ? Math.min(1, waterRatio * 1.2) : 0;
        const fire = fireRatio > 0.22 ? Math.min(1, fireRatio * 1.6) : 0;
        const snow = snowRatio > 0.45 && avgB >= avgR * 0.94 ? Math.min(1, snowRatio * 1.25) : 0;
        const wind = Math.min(1, motion * 0.85);
        const shake = Math.min(1, (motion > 0.35 ? motion * 0.9 : 0) + lightningDecay * 0.55 + fire * 0.4);

        const labels: string[] = [];
        if (water > 0.25) labels.push('Su');
        if (rain > 0.25) labels.push('Yağmur');
        if (fire > 0.25) labels.push('Alev');
        if (snow > 0.25) labels.push('Kar');
        if (lightningDecay > 0.3) labels.push('Şimşek');
        if (shake > 0.3) labels.push('Sarsıntı');

        store.setCurrent({
          water,
          rain,
          fire,
          snow,
          wind,
          shake,
          lightning: lightningDecay,
          ambilightColor: `#${avgR.toString(16).padStart(2, '0')}${avgG.toString(16).padStart(2, '0')}${avgB.toString(16).padStart(2, '0')}`,
          sceneLabel: labels.length > 0 ? labels.join(' · ') : '4D Görüntü Senkronu',
        });
      } catch {
        // Ignore cross-origin tainted frames silently
      }
    }, 130);

    return () => window.clearInterval(timer);
  }, [videoEl, suspended]);

  // YouTube IFrame Player API Integration
  const isYoutube =
    !suspended && !hasScreenShare && video?.sourceType === 'youtube' && Boolean(video.youtubeId);
  const isEmbed =
    !suspended && !hasScreenShare && video?.sourceType === 'embed' && Boolean(video?.url);
  const embedSrc =
    isEmbed && video?.url
      ? /embed|player/i.test(video.url)
        ? video.url
        : `/api/browser/proxy?url=${encodeURIComponent(video.url)}`
      : null;

  useEffect(() => {
    setYtError(null);
    if (!isYoutube || !video?.youtubeId || !ytContainerEl) {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
        ytReadyRef.current = false;
      }
      return;
    }

    let cancelled = false;

    const mountPlayer = () => {
      if (cancelled || !ytContainerEl || !window.YT?.Player) return;
      if (ytPlayerRef.current) {
        suppressSyncUntilRef.current = Date.now() + 900;
        ytPlayerRef.current.loadVideoById(video.youtubeId!, computeSyncedTime(video));
        return;
      }

      ytPlayerRef.current = new window.YT.Player(ytContainerEl, {
        videoId: video.youtubeId!,
        host: 'https://www.youtube.com',
        playerVars: {
          autoplay: video.isPlaying ? 1 : 0,
          controls: 1,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          fs: 1,
          enablejsapi: 1,
          origin: typeof window !== 'undefined' ? window.location.origin : '',
        },
        events: {
          onReady: (e) => {
            ytReadyRef.current = true;
            suppressSyncUntilRef.current = Date.now() + 900;
            try {
              const iframe = e.target.getIframe?.();
              if (iframe) iframe.referrerPolicy = 'strict-origin-when-cross-origin';
            } catch {
              // ignore
            }
            e.target.setVolume(Math.round(screenVolume * 100));
            if (!video.isLive && Number.isFinite(video.playbackRate)) {
              try {
                e.target.setPlaybackRate(video.playbackRate);
              } catch {
                // ignore
              }
            }
            const target = computeSyncedTime(video);
            if (!video.isLive && target > 0.5) {
              e.target.seekTo(target, true);
            }
            if (video.isPlaying) {
              e.target.playVideo();
            } else {
              e.target.pauseVideo();
            }
          },
          onStateChange: (e) => {
            const ps = window.YT?.PlayerState;
            if (!ps) return;
            if (e.data === ps.ENDED) {
              onVideoEnded?.();
              return;
            }
            if (Date.now() < suppressSyncUntilRef.current) return;
            const srv = latestVideoRef.current;
            if (!srv) return;
            if (e.data === ps.PLAYING || e.data === ps.PAUSED) {
              const wantsPlay = e.data === ps.PLAYING;
              if (wantsPlay === srv.isPlaying) return;
              if (!canControlRef.current) {
                suppressSyncUntilRef.current = Date.now() + 700;
                if (srv.isPlaying) e.target.playVideo();
                else e.target.pauseVideo();
                return;
              }
              syncActionRef.current?.({
                action: wantsPlay ? 'play' : 'pause',
                currentTime: e.target.getCurrentTime?.() || srv.currentTime,
              });
            }
          },
          onPlaybackRateChange: (e) => {
            if (Date.now() < suppressSyncUntilRef.current) return;
            const srv = latestVideoRef.current;
            if (!srv || e.data === srv.playbackRate) return;
            if (!canControlRef.current) {
              suppressSyncUntilRef.current = Date.now() + 700;
              try {
                e.target.setPlaybackRate(srv.playbackRate);
              } catch {
                // ignore
              }
              return;
            }
            syncActionRef.current?.({ action: 'rate', playbackRate: e.data });
          },
          onError: (e) => {
            setYtError(getYouTubeErrorMessage(e.data));
          },
        },
      });
    };

    loadYouTubeIframeApi(mountPlayer);

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYoutube, video?.youtubeId, ytContainerEl]);

  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
        ytReadyRef.current = false;
      }
    };
  }, []);

  // Sync YouTube play/pause/seek/volume
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!isYoutube || !player || !ytReadyRef.current || !video) return;

    suppressSyncUntilRef.current = Date.now() + 850;
    player.setVolume(Math.round(screenVolume * 100));
    if (!video.isLive && Number.isFinite(video.playbackRate)) {
      try {
        player.setPlaybackRate(video.playbackRate);
      } catch {
        // ignore unsupported rate
      }
    }

    const expectedTime = computeSyncedTime(video);
    const actual = player.getCurrentTime?.() || 0;
    if (!video.isLive && Math.abs(actual - expectedTime) > 1.6) {
      player.seekTo(expectedTime, true);
    }

    if (video.isPlaying) {
      player.playVideo();
    } else {
      player.pauseVideo();
    }
  }, [isYoutube, video, screenVolume]);

  // Calculate HTML scale so 1280x720 fits the 3D screen cleanly
  const htmlDistanceFactor = width / 3.2;

  return (
    <group position={position}>
      {/* Screen Outer Architectural Bezel */}
      <mesh position={[0, 0, -0.14]} castShadow receiveShadow>
        <boxGeometry args={[width + 0.5, height + 0.5, 0.22]} />
        <meshStandardMaterial color="#0A0B10" metalness={0.5} roughness={0.35} />
      </mesh>

      {/* Subtle Ambient Screen Bounce Light */}
      <pointLight
        position={[0, 0, 2.5]}
        color={video?.url ? '#A5B4FC' : accentColor}
        intensity={video?.isPlaying ? 1.8 : 0.7}
        distance={18}
        decay={1.6}
      />

      {/* Base Screen Surface */}
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[width, height]} />
        {videoTexture ? (
          <meshBasicMaterial map={videoTexture} toneMapped={false} />
        ) : standbyTexture && !isYoutube && !isEmbed && !useHtmlVideoFallback ? (
          <meshBasicMaterial map={standbyTexture} />
        ) : (
          <meshBasicMaterial color="#05060A" />
        )}
      </mesh>

      {/* Live YouTube, Embed, or Non-CORS Video Html Surface Mapped to 3D Screen */}
      {(isYoutube || isEmbed || useHtmlVideoFallback) && (
        <Html
          transform
          position={[0, 0, 0.03]}
          distanceFactor={htmlDistanceFactor}
          style={{
            width: '1280px',
            height: '720px',
            pointerEvents: interactiveHtml || isEmbed ? 'auto' : 'none',
          }}
        >
          <div className="relative h-full w-full overflow-hidden rounded-sm bg-black">
            {isYoutube && <div ref={setYtContainerEl} className="h-full w-full" />}
            {isEmbed && embedSrc && (
              <iframe
                src={embedSrc}
                className="h-full w-full border-0"
                allow="autoplay; fullscreen"
                referrerPolicy="no-referrer"
              />
            )}
            {useHtmlVideoFallback && video?.url && (
              <HtmlFallbackHlsVideo
                url={video.url}
                isLive={video.isLive}
                isPlaying={video.isPlaying}
                currentTime={video.currentTime}
                updatedAt={video.updatedAt}
                playbackRate={video.playbackRate}
                volume={screenVolume}
              />
            )}
            {ytError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/92 p-10 text-center text-zinc-200">
                <AlertCircle className="h-16 w-16 text-amber-400" />
                <p className="mt-4 max-w-2xl text-2xl font-medium">{ytError}</p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  {video?.youtubeId && (
                    <a
                      href={`https://www.youtube.com/watch?v=${video.youtubeId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-lg font-semibold text-black hover:bg-zinc-200"
                    >
                      <ExternalLink className="h-5 w-5" />
                      <span>YouTube&apos;da Aç (Eklentiyle İzlet)</span>
                    </a>
                  )}
                  <a
                    href="/api/extension/download"
                    download="luma-video-koprusu-eklentisi.zip"
                    className="flex items-center gap-2 rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-lg font-semibold text-white hover:bg-[#6D4AF5]"
                  >
                    <span>Luma Eklentisini İndir</span>
                  </a>
                </div>
              </div>
            )}
            {streamError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 p-6 text-center text-zinc-200">
                <AlertCircle className="h-12 w-12 text-amber-400" />
                <p className="mt-3 text-xl font-medium">{streamError}</p>
              </div>
            )}
          </div>
        </Html>
      )}

      {/* Unmute prompt badge if browser autoplay forced mute */}
      {mutedPrompt && videoEl && (
        <Html position={[0, -height / 2 + 0.45, 0.1]} center>
          <button
            type="button"
            onClick={() => {
              videoEl.muted = false;
              videoEl.volume = screenVolume;
              setMutedPrompt(false);
            }}
            className="flex items-center gap-2 rounded-full border border-white/20 bg-[#10121A]/90 px-4 py-1.5 text-xs font-medium text-white shadow-lg"
          >
            <VolumeX className="h-3.5 w-3.5 text-amber-400" />
            <span>Tarayıcı sesi susturdu — Perde Sesini Aç</span>
            <Volume2 className="h-3.5 w-3.5 text-[#7C5CFF]" />
          </button>
        </Html>
      )}

      {/* Live IPTV Indicator Badge on Screen Frame */}
      {video?.isLive && video.url && (
        <Html position={[-width / 2 + 0.9, height / 2 - 0.3, 0.08]} center>
          <div className="flex items-center gap-1.5 rounded-full border border-red-500/40 bg-black/75 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-red-400">
            <Radio className="h-3 w-3 animate-pulse" />
            <span>CANLI</span>
          </div>
        </Html>
      )}
    </group>
  );
}

function HtmlFallbackHlsVideo({
  url,
  isLive,
  isPlaying,
  currentTime,
  updatedAt,
  playbackRate,
  volume,
}: {
  url: string;
  isLive: boolean;
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  playbackRate: number;
  volume: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let hls: Hls | null = null;
    if (url.toLowerCase().includes('.m3u8') && Hls.isSupported()) {
      hls = new Hls({ lowLatencyMode: isLive });
      hls.loadSource(url);
      hls.attachMedia(el);
    } else {
      el.src = url;
    }
    return () => {
      hls?.destroy();
    };
  }, [url, isLive]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, volume));
    if (!isLive) {
      const target = isPlaying
        ? currentTime + Math.max(0, (Date.now() - updatedAt) / 1000) * playbackRate
        : currentTime;
      if (Math.abs((el.currentTime || 0) - target) > 1.5) {
        try {
          el.currentTime = target;
        } catch {
          // ignore
        }
      }
    }
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isLive, isPlaying, currentTime, updatedAt, playbackRate, volume]);

  return <video ref={ref} className="h-full w-full bg-black object-contain" playsInline />;
}
