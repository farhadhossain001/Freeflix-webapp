import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as dashjs from 'dashjs';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Gauge,
  Globe,
  Info,
  ListVideo,
  Loader2,
  Lock,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Subtitles,
  Sun,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CaptionTrack,
  CatalogItem,
  DubOption,
  PlayResponse,
  SeriesDetailResponse,
  StreamSource,
} from '../types';
import { api } from '../lib/api';
import { getPreferences } from '../lib/preferences';
import {
  cn,
  formatBytes,
  formatEpCode,
  formatRuntimeMinutes,
  formatTime,
  getWatchSeriesHref,
  selectPreferredStream,
  srtToVttClient,
} from '../lib/utils';
import { PosterCard } from '../components/PosterCard';

type PlayerMenu = null | 'languages' | 'subtitles' | 'quality' | 'speed' | 'episodes' | 'details';
type FitMode = 'contain' | 'cover' | 'fill';

const FIT_ORDER: FitMode[] = ['contain', 'cover', 'fill'];
const FIT_LABELS: Record<FitMode, string> = {
  contain: 'Fit',
  cover: 'Zoom',
  fill: 'Fill',
};
const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export function WatchPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const movieId = searchParams.get('movieId') || undefined;
  const seriesId = searchParams.get('seriesId') || undefined;
  const seasonParam = searchParams.get('season') ? Number(searchParams.get('season')) : undefined;
  const episodeParam = searchParams.get('episode') ? Number(searchParams.get('episode')) : undefined;
  const subjectIdParam = searchParams.get('subjectId') || undefined;
  const titleParam = searchParams.get('title') || '';
  const episodeTitleParam = searchParams.get('episodeTitle') || '';

  const isSeries = Boolean(seriesId);

  // Refs
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dashRef = useRef<dashjs.MediaPlayerClass | null>(null);
  const seekTrackRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hideOverlayTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const touchGestureRef = useRef<{
    startX: number;
    startY: number;
    mode: 'none' | 'seek' | 'brightness' | 'volume';
    initialTime: number;
    initialBrightness: number;
    initialVolume: number;
    moved: boolean;
  } | null>(null);
  const pendingSeekRef = useRef<number>(0);
  const autoRecoveredRef = useRef<boolean>(false);
  const usedProxyFallbackRef = useRef<boolean>(false);
  const localSubUrlRef = useRef<string | null>(null);

  // Stream / Data state
  const [playData, setPlayData] = useState<PlayResponse | null>(null);
  const [activeSubjectId, setActiveSubjectId] = useState<string>(subjectIdParam || '');
  const [mergedDubs, setMergedDubs] = useState<DubOption[]>([]);
  const [streams, setStreams] = useState<StreamSource[]>([]);
  const [activeStream, setActiveStream] = useState<StreamSource | null>(null);
  const [captions, setCaptions] = useState<CaptionTrack[]>([]);
  const [activeCaptionId, setActiveCaptionId] = useState<string | null>(null);
  const [localCaption, setLocalCaption] = useState<{ label: string; url: string } | null>(null);
  const [seriesDetail, setSeriesDetail] = useState<SeriesDetailResponse | null>(null);
  const [pickerSeason, setPickerSeason] = useState<number>(seasonParam || 1);
  const [recommendations, setRecommendations] = useState<CatalogItem[]>([]);

  // Status state
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshingLink, setIsRefreshingLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [brightness, setBrightness] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [showRemaining, setShowRemaining] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [activeMenu, setActiveMenu] = useState<PlayerMenu>(null);

  // Scrubbing & HUD state
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [seekHud, setSeekHud] = useState<string | null>(null);
  const [doubleTapRipple, setDoubleTapRipple] = useState<'left' | 'right' | null>(null);
  const [volumeHud, setVolumeHud] = useState<number | null>(null);
  const [brightnessHud, setBrightnessHud] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Cleanup local subtitle blob URL on unmount
  useEffect(() => {
    return () => {
      if (localSubUrlRef.current) {
        URL.revokeObjectURL(localSubUrlRef.current);
      }
      if (dashRef.current) {
        try {
          dashRef.current.destroy();
        } catch {
          // ignore
        }
        dashRef.current = null;
      }
    };
  }, []);

  // Overlay auto-hide helper
  const scheduleOverlayHide = useCallback(() => {
    if (hideOverlayTimerRef.current) {
      window.clearTimeout(hideOverlayTimerRef.current);
    }
    if (isPlaying && !activeMenu && !isScrubbing) {
      hideOverlayTimerRef.current = window.setTimeout(() => {
        setOverlayVisible(false);
      }, 3500);
    }
  }, [isPlaying, activeMenu, isScrubbing]);

  useEffect(() => {
    if (overlayVisible) scheduleOverlayHide();
    return () => {
      if (hideOverlayTimerRef.current) window.clearTimeout(hideOverlayTimerRef.current);
    };
  }, [overlayVisible, isPlaying, activeMenu, isScrubbing, scheduleOverlayHide]);

  // Track Fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs && screen.orientation && 'unlock' in screen.orientation) {
        try {
          screen.orientation.unlock();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Resolve playable stream
  const loadPlay = useCallback(
    async (opts?: { fresh?: boolean; overrideSubjectId?: string; preserveTime?: number }) => {
      if (opts?.preserveTime && opts.preserveTime > 0) {
        pendingSeekRef.current = opts.preserveTime;
      }
      if (opts?.fresh) {
        setIsRefreshingLink(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const res = await api.resolvePlay({
          movieId,
          seriesId,
          season: seasonParam,
          episode: episodeParam,
          subjectId: opts?.overrideSubjectId ?? subjectIdParam,
          title: titleParam || undefined,
          fresh: opts?.fresh,
        });

        setPlayData(res);
        setActiveSubjectId(res.subjectId);
        setStreams(res.streams);

        // Merge available dubs so switching languages never erases other options
        setMergedDubs((prev) => {
          const map = new Map<string, DubOption>();
          for (const d of prev) map.set(d.subjectId, d);
          for (const d of res.availableLanguages) map.set(d.subjectId, d);
          if (res.subjectId && !map.has(res.subjectId)) {
            map.set(res.subjectId, {
              subjectId: res.subjectId,
              lanName: res.language || 'Original',
              lanCode: '',
            });
          }
          return Array.from(map.values());
        });

        setCaptions(res.captions);

        // Auto-select preferred quality from Settings
        const prefs = getPreferences();
        const chosen = selectPreferredStream(res.streams, prefs.preferredQuality);
        usedProxyFallbackRef.current = false;
        setActiveStream(chosen);

        // Auto-enable English/first subtitle if enabled in Settings
        if (!opts?.overrideSubjectId && prefs.subtitlesEnabled && res.captions.length > 0) {
          const en =
            res.captions.find(
              (c) => c.languageCode === 'en' || c.language.toLowerCase().startsWith('english')
            ) ?? res.captions[0];
          setActiveCaptionId(en.captionId);
        }

        if (!chosen) {
          setError('No playable streams are available for this title right now.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to resolve stream');
      } finally {
        setIsLoading(false);
        setIsRefreshingLink(false);
      }
    },
    [movieId, seriesId, seasonParam, episodeParam, subjectIdParam, titleParam]
  );

  // Initial load on route change
  useEffect(() => {
    autoRecoveredRef.current = false;
    usedProxyFallbackRef.current = false;
    pendingSeekRef.current = 0;
    setMergedDubs([]);
    setLocalCaption(null);
    setActiveCaptionId(null);
    void loadPlay();
  }, [loadPlay]);

  // Load Series detail for episode picker
  useEffect(() => {
    if (!isSeries || !seriesId) return;
    setPickerSeason(seasonParam || 1);
    api
      .getSeriesDetail(seriesId, { subjectId: subjectIdParam, title: titleParam || undefined })
      .then((d) => setSeriesDetail(d))
      .catch(() => {
        // ignore
      });
  }, [isSeries, seriesId, seasonParam, subjectIdParam, titleParam]);

  // Load More Like This recommendations
  useEffect(() => {
    const industry = playData?.catalog?.industry || 'All';
    const loader = isSeries ? api.getSeries : api.getMovies;
    loader({ limit: 12, industry: industry === 'All' ? undefined : industry, sort: 'trending' })
      .then((res) => {
        const currentId = movieId || seriesId;
        setRecommendations(res.items.filter((i) => i.id !== currentId).slice(0, 12));
      })
      .catch(() => {
        setRecommendations([]);
      });
  }, [playData?.catalog?.industry, isSeries, movieId, seriesId]);

  // Attach MP4 or DASH source to <video> — ALWAYS through the /api/stream proxy
  const attachStream = useCallback(
    (stream: StreamSource | null) => {
      const video = videoRef.current;
      if (!video || !stream) return;

      if (dashRef.current) {
        try {
          dashRef.current.destroy();
        } catch {
          // ignore
        }
        dashRef.current = null;
      }

      const sourceUrl =
        stream.proxyUrl ||
        `/api/stream?url=${encodeURIComponent(stream.url)}${
          stream.signCookie ? `&cookie=${encodeURIComponent(stream.signCookie)}` : ''
        }`;

      setIsBuffering(true);

      if (stream.format === 'dash') {
        const player = dashjs.MediaPlayer().create();
        player.initialize(video, sourceUrl, true);
        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          if (pendingSeekRef.current > 0) {
            video.currentTime = pendingSeekRef.current;
            pendingSeekRef.current = 0;
          }
          video.playbackRate = playbackRate;
        });
        player.on(dashjs.MediaPlayer.events.ERROR, () => {
          if (!autoRecoveredRef.current) {
            autoRecoveredRef.current = true;
            const pos = video.currentTime || currentTime;
            showToast('Refreshing signed stream link…');
            void loadPlay({ fresh: true, overrideSubjectId: activeSubjectId || undefined, preserveTime: pos });
          } else {
            setError('Playback failed. The stream link may have expired.');
            setIsBuffering(false);
          }
        });
        dashRef.current = player;
      } else {
        video.src = sourceUrl;
        video.load();
        const attemptPlay = () => {
          if (pendingSeekRef.current > 0) {
            video.currentTime = pendingSeekRef.current;
            pendingSeekRef.current = 0;
          }
          video.playbackRate = playbackRate;
          void video.play().catch(() => {
            setIsPlaying(false);
          });
        };
        video.addEventListener('loadedmetadata', attemptPlay, { once: true });
      }
    },
    [playbackRate, activeSubjectId, currentTime, loadPlay, showToast]
  );

  useEffect(() => {
    if (activeStream) {
      attachStream(activeStream);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStream]);

  // Apply playbackRate & volume
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = isMuted;
  }, [volume, isMuted]);

  // Sync active subtitle track mode on <video>
  const activeCaptionUrl = useMemo(() => {
    if (activeCaptionId === 'local' && localCaption) return localCaption.url;
    if (!activeCaptionId) return null;
    return captions.find((c) => c.captionId === activeCaptionId)?.proxyUrl ?? null;
  }, [activeCaptionId, captions, localCaption]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = activeCaptionUrl ? 'showing' : 'hidden';
    }
  }, [activeCaptionUrl, activeStream]);

  // Actions
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
    setOverlayVisible(true);
    scheduleOverlayHide();
  }, [scheduleOverlayHide]);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.max(0, Math.min(duration || v.duration || 0, v.currentTime + delta));
      v.currentTime = target;
      setCurrentTime(target);
      setDoubleTapRipple(delta < 0 ? 'left' : 'right');
      window.setTimeout(() => setDoubleTapRipple(null), 500);
    },
    [duration]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((m) => !m);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    if (!container) return;
    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen();
        if (screen.orientation && 'lock' in screen.orientation) {
          try {
            await (screen.orientation as unknown as { lock: (mode: string) => Promise<void> }).lock('landscape');
          } catch {
            // Orientation lock optional / not supported on desktop
          }
        }
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  const cycleFitMode = useCallback(() => {
    setFitMode((prev) => {
      const idx = FIT_ORDER.indexOf(prev);
      const next = FIT_ORDER[(idx + 1) % FIT_ORDER.length];
      showToast(`Zoom: ${FIT_LABELS[next]}`);
      return next;
    });
  }, [showToast]);

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await v.requestPictureInPicture();
      }
    } catch {
      showToast('Picture-in-Picture unavailable');
    }
  }, [showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        if (activeMenu) {
          setActiveMenu(null);
          return;
        }
        return;
      }
      if (isLocked) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          seekBy(-10);
          break;
        case 'arrowright':
          e.preventDefault();
          seekBy(10);
          break;
        case 'arrowup':
          e.preventDefault();
          setIsMuted(false);
          setVolume((prev) => {
            const next = Math.min(1, Math.round((prev + 0.1) * 10) / 10);
            setVolumeHud(next);
            window.setTimeout(() => setVolumeHud(null), 900);
            return next;
          });
          break;
        case 'arrowdown':
          e.preventDefault();
          setVolume((prev) => {
            const next = Math.max(0, Math.round((prev - 0.1) * 10) / 10);
            setVolumeHud(next);
            window.setTimeout(() => setVolumeHud(null), 900);
            return next;
          });
          break;
        case 'm':
          toggleMute();
          break;
        case 'f':
          void toggleFullscreen();
          break;
        case 'c':
          if (activeCaptionId) setActiveCaptionId(null);
          else if (localCaption) setActiveCaptionId('local');
          else if (captions.length > 0) setActiveCaptionId(captions[0].captionId);
          showToast(activeCaptionId ? 'Subtitles off' : 'Subtitles on');
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeMenu, isLocked, togglePlay, seekBy, toggleMute, toggleFullscreen, activeCaptionId, localCaption, captions, showToast]);

  // Video error handler: auto-recover once with fresh=true re-resolve
  const handleVideoError = () => {
    const v = videoRef.current;
    const pos = v?.currentTime || currentTime;

    if (!autoRecoveredRef.current) {
      autoRecoveredRef.current = true;
      showToast('Refreshing signed stream link…');
      void loadPlay({ fresh: true, overrideSubjectId: activeSubjectId || undefined, preserveTime: pos });
      return;
    }

    setIsBuffering(false);
    setError('Stream playback failed. Please try again.');
  };

  // Switch stream quality preserving currentTime
  const handleSelectStream = (s: StreamSource) => {
    const pos = videoRef.current?.currentTime || currentTime;
    pendingSeekRef.current = pos;
    usedProxyFallbackRef.current = false;
    setActiveStream(s);
    setActiveMenu(null);
    showToast(`Quality: ${s.quality}`);
  };

  // Switch audio dub language preserving currentTime
  const handleSelectLanguage = (dub: DubOption) => {
    if (dub.subjectId === activeSubjectId) {
      setActiveMenu(null);
      return;
    }
    const pos = videoRef.current?.currentTime || currentTime;
    setActiveMenu(null);
    showToast(`Switching to ${dub.lanName}…`);
    void loadPlay({ overrideSubjectId: dub.subjectId, preserveTime: pos });
  };

  // Local subtitle file upload (.srt / .vtt -> client-side Blob WebVTT)
  const handleLocalSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const vtt = srtToVttClient(text);
      if (localSubUrlRef.current) URL.revokeObjectURL(localSubUrlRef.current);
      const blob = new Blob([vtt], { type: 'text/vtt' });
      const blobUrl = URL.createObjectURL(blob);
      localSubUrlRef.current = blobUrl;
      setLocalCaption({ label: file.name, url: blobUrl });
      setActiveCaptionId('local');
      setActiveMenu(null);
      showToast(`Loaded ${file.name}`);
    } catch {
      showToast('Could not read subtitle file');
    } finally {
      e.target.value = '';
    }
  };

  // Seekbar pointer scrubbing
  const computeScrubTime = (clientX: number) => {
    const rect = seekTrackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || duration <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const t = computeScrubTime(e.clientX);
    setScrubTime(t);
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    setScrubTime(computeScrubTime(e.clientX));
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    const t = computeScrubTime(e.clientX);
    if (videoRef.current) videoRef.current.currentTime = t;
    setCurrentTime(t);
    setIsScrubbing(false);
    setScrubTime(null);
    scheduleOverlayHide();
  };

  // Surface tap / double-tap / touch gestures
  const handleSurfaceTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isLocked || activeMenu) return;
    const t = e.touches[0];
    if (!t) return;
    touchGestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      mode: 'none',
      initialTime: currentTime,
      initialBrightness: brightness,
      initialVolume: volume,
      moved: false,
    };
  };

  const handleSurfaceTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = touchGestureRef.current;
    const rect = playerContainerRef.current?.getBoundingClientRect();
    const t = e.touches[0];
    if (!g || !rect || !t || isLocked || activeMenu) return;

    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;
    if (g.mode === 'none' && (Math.abs(dx) > 14 || Math.abs(dy) > 14)) {
      g.moved = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        g.mode = 'seek';
      } else {
        const relX = (g.startX - rect.left) / rect.width;
        g.mode = relX < 0.5 ? 'brightness' : 'volume';
      }
    }

    if (g.mode === 'seek' && duration > 0) {
      const deltaSec = (dx / rect.width) * 120;
      const target = Math.max(0, Math.min(duration, g.initialTime + deltaSec));
      const sign = deltaSec >= 0 ? '+' : '-';
      setSeekHud(`${sign}${formatTime(Math.abs(deltaSec))} → ${formatTime(target)}`);
      setScrubTime(target);
    } else if (g.mode === 'brightness') {
      const delta = -dy / rect.height;
      const next = Math.max(0.35, Math.min(1.4, g.initialBrightness + delta));
      setBrightness(next);
      setBrightnessHud(next);
    } else if (g.mode === 'volume') {
      const delta = -dy / rect.height;
      const next = Math.max(0, Math.min(1, g.initialVolume + delta));
      setIsMuted(next === 0);
      setVolume(next);
      setVolumeHud(next);
    }
  };

  const handleSurfaceTouchEnd = () => {
    const g = touchGestureRef.current;
    touchGestureRef.current = null;
    if (!g) return;
    if (g.mode === 'seek' && scrubTime !== null && videoRef.current) {
      videoRef.current.currentTime = scrubTime;
      setCurrentTime(scrubTime);
    }
    setSeekHud(null);
    setScrubTime(null);
    setVolumeHud(null);
    setBrightnessHud(null);
  };

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeMenu) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;

    if (isLocked) {
      setOverlayVisible(true);
      if (hideOverlayTimerRef.current) window.clearTimeout(hideOverlayTimerRef.current);
      hideOverlayTimerRef.current = window.setTimeout(() => setOverlayVisible(false), 2600);
      return;
    }

    const side: 'left' | 'right' = relX < 0.5 ? 'left' : 'right';
    const now = Date.now();
    if (lastTapRef.current && now - lastTapRef.current.time < 280 && lastTapRef.current.side === side) {
      lastTapRef.current = null;
      seekBy(side === 'left' ? -10 : 10);
      return;
    }
    lastTapRef.current = { time: now, side };
    setOverlayVisible((v) => !v);
  };

  const displayTitle = playData?.catalog?.title || titleParam || 'Loading…';
  const epCode = isSeries && seasonParam && episodeParam ? formatEpCode(seasonParam, episodeParam) : null;
  const activeTime = scrubTime ?? currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (activeTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;

  const hasCustomSettings =
    playbackRate !== 1.0 || Boolean(activeCaptionUrl) || fitMode !== 'contain' || isMuted;

  const currentSeasonObj =
    seriesDetail?.seasons.find((s) => s.season === pickerSeason) ?? seriesDetail?.seasons[0] ?? null;

  const objectFitClass =
    fitMode === 'cover' ? 'object-cover' : fitMode === 'fill' ? 'object-fill' : 'object-contain';

  return (
    <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA] flex flex-col">
      {/* Hidden local subtitle file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt"
        onChange={(e) => void handleLocalSubtitleFile(e)}
        className="hidden"
      />

      {/* Video Player Container (sticky 16:9 in portrait, fullscreen in landscape) */}
      <div
        ref={playerContainerRef}
        className={cn(
          'relative bg-black select-none overflow-hidden w-full',
          isFullscreen
            ? 'fixed inset-0 z-50 h-screen w-screen'
            : 'sticky top-0 z-30 aspect-video max-h-[70vh] mx-auto'
        )}
        onTouchStart={handleSurfaceTouchStart}
        onTouchMove={handleSurfaceTouchMove}
        onTouchEnd={handleSurfaceTouchEnd}
        onMouseMove={() => {
          if (isFullscreen && !overlayVisible) setOverlayVisible(true);
        }}
      >
        <video
          ref={videoRef}
          playsInline
          crossOrigin="anonymous"
          style={{ filter: `brightness(${brightness})` }}
          className={cn('w-full h-full bg-black transition-[filter] duration-100', objectFitClass)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onPlaying={() => setIsBuffering(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!isScrubbing) setCurrentTime(v.currentTime);
            if (v.duration && Number.isFinite(v.duration)) setDuration(v.duration);
            if (v.buffered.length > 0) {
              setBufferedEnd(v.buffered.end(v.buffered.length - 1));
            }
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (v.duration && Number.isFinite(v.duration)) setDuration(v.duration);
          }}
          onError={handleVideoError}
        >
          {activeCaptionUrl && (
            <track
              key={activeCaptionUrl}
              kind="subtitles"
              src={activeCaptionUrl}
              srcLang="en"
              label="Subtitles"
              default
            />
          )}
        </video>

        {/* Tap / double-tap interaction layer */}
        <div
          className="absolute inset-0 z-10"
          onClick={handleSurfaceClick}
        />

        {/* Buffering / Loading Spinner */}
        {(isLoading || isBuffering || isRefreshingLink) && !error && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none bg-black/25 gap-2">
            <Loader2 className="w-10 h-10 text-[#00E084] animate-spin" />
            {(isRefreshingLink || isLoading) && (
              <span className="text-xs font-medium text-[#F5F7FA] bg-[#0A0D10]/75 px-3 py-1 rounded-full">
                {isRefreshingLink ? 'Refreshing signed stream link…' : 'Loading stream…'}
              </span>
            )}
          </div>
        )}

        {/* Error Overlay */}
        {error && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0A0D10]/92 px-6 text-center gap-3">
            <p className="text-sm text-[#FB7185] max-w-sm">{error}</p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  autoRecoveredRef.current = false;
                  void loadPlay({ fresh: true });
                }}
                className="px-5 py-2 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="px-5 py-2 rounded-full bg-[#1A2029] text-[#F5F7FA] text-sm font-semibold border border-white/10"
              >
                Back
              </button>
            </div>
          </div>
        )}

        {/* Double-tap seek ripple HUD */}
        {doubleTapRipple && (
          <div
            className={cn(
              'absolute top-1/2 -translate-y-1/2 z-20 px-5 py-4 rounded-full bg-black/55 backdrop-blur-sm flex flex-col items-center gap-1 pointer-events-none',
              doubleTapRipple === 'left' ? 'left-8' : 'right-8'
            )}
          >
            {doubleTapRipple === 'left' ? (
              <RotateCcw className="w-6 h-6 text-[#00E084]" />
            ) : (
              <RotateCw className="w-6 h-6 text-[#00E084]" />
            )}
            <span className="text-xs font-bold text-[#F5F7FA] tabular-nums">
              {doubleTapRipple === 'left' ? '-10s' : '+10s'}
            </span>
          </div>
        )}

        {/* Gesture HUDs */}
        {seekHud && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 px-4 py-2 rounded-full bg-[#0A0D10]/85 border border-[#00E084]/40 text-sm font-bold text-[#F5F7FA] tabular-nums pointer-events-none">
            {seekHud}
          </div>
        )}
        {brightnessHud !== null && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 px-4 py-2.5 rounded-2xl bg-[#0A0D10]/85 border border-white/10 flex items-center gap-2.5 pointer-events-none">
            <Sun className="w-4 h-4 text-[#00E084]" />
            <div className="w-24 h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full bg-[#00E084]"
                style={{ width: `${Math.round(((brightnessHud - 0.35) / 1.05) * 100)}%` }}
              />
            </div>
          </div>
        )}
        {volumeHud !== null && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 px-4 py-2.5 rounded-2xl bg-[#0A0D10]/85 border border-white/10 flex items-center gap-2.5 pointer-events-none">
            <Volume2 className="w-4 h-4 text-[#00E084]" />
            <div className="w-24 h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full bg-[#00E084]"
                style={{ width: `${Math.round(volumeHud * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Controls Overlay */}
        <div
          className={cn(
            'absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 pointer-events-none',
            overlayVisible ? 'opacity-100' : 'opacity-0'
          )}
        >
          {/* Lock Toggle Button (Left Edge Center) */}
          <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsLocked((l) => !l);
              }}
              aria-label={isLocked ? 'Unlock controls' : 'Lock controls'}
              className="w-10 h-10 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:border-[#00E084]/50"
            >
              {isLocked ? <Lock className="w-4 h-4 text-[#00E084]" /> : <Unlock className="w-4 h-4" />}
            </button>
            {isLocked && (
              <span className="px-3 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] font-semibold text-white">
                Locked · Tap to unlock
              </span>
            )}
          </div>

          {/* Top Gradient Bar */}
          {!isLocked && (
            <div className="bg-gradient-to-b from-black/80 via-black/35 to-transparent px-3 pt-2.5 pb-6 flex items-center justify-between gap-2 pointer-events-auto">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isFullscreen) void toggleFullscreen();
                    else navigate(-1);
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/10 shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{displayTitle}</p>
                  {epCode && (
                    <p className="text-[11px] text-[#9AA3B2] truncate">
                      {epCode}
                      {episodeTitleParam ? ` · ${episodeTitleParam}` : ''}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleMute();
                  }}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/10"
                >
                  {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenu('speed');
                  }}
                  aria-label="Player settings"
                  className="relative w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/10"
                >
                  <Settings className="w-4 h-4" />
                  {hasCustomSettings && (
                    <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#00E084]" />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Center Play/Pause Button */}
          {!isLocked && !isBuffering && !isLoading && !error && (
            <div className="flex items-center justify-center gap-8 pointer-events-none">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="pointer-events-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/45 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white hover:bg-[#00E084]/25 hover:border-[#00E084] transition-transform active:scale-95"
              >
                {isPlaying ? (
                  <Pause className="w-7 h-7 fill-white" />
                ) : (
                  <Play className="w-7 h-7 fill-white ml-0.5" />
                )}
              </button>
            </div>
          )}

          {/* Bottom Gradient Controls */}
          {!isLocked && (
            <div className="bg-gradient-to-t from-black/88 via-black/45 to-transparent px-3 sm:px-4 pt-8 pb-2.5 space-y-2 pointer-events-auto">
              {/* Row 1: Time | Emerald Seekbar | Total/-Remaining | Fullscreen */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                <span className="text-[11px] font-semibold text-white tabular-nums w-11 text-left shrink-0">
                  {formatTime(activeTime)}
                </span>

                <div
                  ref={seekTrackRef}
                  className="relative flex-1 h-6 flex items-center cursor-pointer touch-none group"
                  onPointerDown={handleSeekPointerDown}
                  onPointerMove={handleSeekPointerMove}
                  onPointerUp={handleSeekPointerUp}
                  onPointerCancel={handleSeekPointerUp}
                >
                  {/* Floating preview bubble while scrubbing */}
                  {isScrubbing && scrubTime !== null && (
                    <div
                      className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-[#00E084] text-[#041A11] text-[10px] font-bold tabular-nums pointer-events-none"
                      style={{ left: `${progressPct}%` }}
                    >
                      {formatTime(scrubTime)}
                    </div>
                  )}

                  {/* Base track */}
                  <div className="relative w-full h-1 group-hover:h-1.5 rounded-full bg-white/25 transition-all">
                    {/* Buffered track */}
                    <div
                      className="absolute left-0 top-0 bottom-0 rounded-full bg-white/35"
                      style={{ width: `${bufferedPct}%` }}
                    />
                    {/* Emerald active track */}
                    <div
                      className="absolute left-0 top-0 bottom-0 rounded-full bg-[#00E084]"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {/* Glowing emerald thumb */}
                  <span
                    className="absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#00E084] shadow-[0_0_10px_rgba(0,224,132,0.85)] ring-2 ring-white/80 pointer-events-none"
                    style={{ left: `${progressPct}%` }}
                  />
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRemaining((r) => !r);
                  }}
                  className="text-[11px] font-semibold text-white/90 tabular-nums w-12 text-right shrink-0"
                  title="Toggle remaining time"
                >
                  {showRemaining ? `-${formatTime(Math.max(0, duration - activeTime))}` : formatTime(duration)}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleFullscreen();
                  }}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/10 shrink-0"
                >
                  {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              </div>

              {/* Row 2: Fullscreen quick-action strip */}
              {isFullscreen && (
                <div className="flex items-center justify-end gap-1.5 sm:gap-2 flex-wrap">
                  {isSeries && seriesDetail && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveMenu('episodes');
                      }}
                      className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                    >
                      Episodes
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleFitMode();
                    }}
                    className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                  >
                    {FIT_LABELS[fitMode]}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('languages');
                    }}
                    className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                  >
                    Languages
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('subtitles');
                    }}
                    className={cn(
                      'h-7 px-2.5 rounded-md text-[11px] font-semibold',
                      activeCaptionUrl ? 'bg-[#00E084] text-[#041A11]' : 'bg-white/10 hover:bg-white/20 text-white'
                    )}
                  >
                    Subtitles
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('speed');
                    }}
                    className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white tabular-nums"
                  >
                    {playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}×
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('quality');
                    }}
                    className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-1"
                  >
                    {activeStream?.quality || 'Auto'}
                    <ChevronDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void togglePiP();
                    }}
                    aria-label="Picture in picture"
                    className="h-7 w-7 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Toast inside player (for fullscreen visibility) */}
        {toast && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-[#19222B]/95 border border-[#00E084]/40 text-xs font-semibold text-[#F5F7FA] shadow-lg whitespace-nowrap pointer-events-none">
            {toast}
          </div>
        )}

        {/* Scrollable Menu Modals (rendered inside fullscreen container so they work in fullscreen!) */}
        {activeMenu && (
          <div
            className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
            onClick={() => setActiveMenu(null)}
          >
            <div
              className="w-full max-w-md max-h-[75vh] overflow-y-auto rounded-2xl bg-[#14181F] border border-white/10 shadow-2xl p-4 space-y-2.5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-1.5 sticky top-0 bg-[#14181F] z-10">
                <h3 className="font-display text-base font-bold text-[#F5F7FA] capitalize">
                  {activeMenu === 'details' ? 'Details' : activeMenu}
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveMenu(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-[#1A2029] text-[#9AA3B2] hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Languages Menu */}
              {activeMenu === 'languages' && (
                <div className="space-y-1.5">
                  {mergedDubs.length === 0 ? (
                    <p className="text-xs text-[#9AA3B2] py-4 text-center">
                      Only original audio is available for this stream.
                    </p>
                  ) : (
                    mergedDubs.map((dub) => {
                      const active = dub.subjectId === activeSubjectId;
                      return (
                        <button
                          key={dub.subjectId}
                          type="button"
                          onClick={() => handleSelectLanguage(dub)}
                          className={cn(
                            'w-full px-3.5 py-3 rounded-xl flex items-center justify-between text-left transition-colors',
                            active ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                          )}
                        >
                          <span className="text-sm font-semibold">
                            {dub.lanName}
                            {dub.original ? ' (Original)' : ''}
                          </span>
                          {active && <Check className="w-4 h-4 text-[#00E084]" />}
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* Quality Menu */}
              {activeMenu === 'quality' && (
                <div className="space-y-1.5">
                  {streams.map((s) => {
                    const active = s.id === activeStream?.id;
                    const size = formatBytes(s.sizeBytes);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleSelectStream(s)}
                        className={cn(
                          'w-full px-3.5 py-3 rounded-xl flex items-center justify-between text-left transition-colors',
                          active ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="text-sm font-semibold">{s.quality}</span>
                          <span
                            className={cn(
                              'px-1.5 py-0.5 rounded text-[10px] font-bold uppercase',
                              s.format === 'dash'
                                ? 'bg-[#382408] text-[#F59E0B]'
                                : 'bg-white/10 text-[#9AA3B2]'
                            )}
                          >
                            {s.format === 'dash' ? 'DASH Adaptive' : 'MP4'}
                          </span>
                          {size && <span className="text-xs text-[#6B7382] tabular-nums">{size}</span>}
                        </div>
                        {active && <Check className="w-4 h-4 text-[#00E084]" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Subtitles Menu */}
              {activeMenu === 'subtitles' && (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCaptionId(null);
                      setActiveMenu(null);
                    }}
                    className={cn(
                      'w-full px-3.5 py-3 rounded-xl flex items-center justify-between text-left',
                      !activeCaptionId ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                    )}
                  >
                    <span className="text-sm font-semibold">Off</span>
                    {!activeCaptionId && <Check className="w-4 h-4 text-[#00E084]" />}
                  </button>

                  {localCaption && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCaptionId('local');
                        setActiveMenu(null);
                      }}
                      className={cn(
                        'w-full px-3.5 py-3 rounded-xl flex items-center justify-between text-left',
                        activeCaptionId === 'local'
                          ? 'bg-[#0A3323] text-[#00E084]'
                          : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                      )}
                    >
                      <span className="text-sm font-semibold truncate">{localCaption.label} (Local)</span>
                      {activeCaptionId === 'local' && <Check className="w-4 h-4 text-[#00E084]" />}
                    </button>
                  )}

                  {captions.map((cap) => {
                    const active = activeCaptionId === cap.captionId;
                    return (
                      <button
                        key={cap.captionId}
                        type="button"
                        onClick={() => {
                          setActiveCaptionId(cap.captionId);
                          setActiveMenu(null);
                        }}
                        className={cn(
                          'w-full px-3.5 py-3 rounded-xl flex items-center justify-between text-left',
                          active ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                        )}
                      >
                        <span className="text-sm font-semibold">{cap.language}</span>
                        {active && <Check className="w-4 h-4 text-[#00E084]" />}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full mt-2 px-3.5 py-3 rounded-xl border border-dashed border-[#00E084]/40 bg-[#0A3323]/30 hover:bg-[#0A3323]/55 text-[#00E084] flex items-center justify-center gap-2 text-xs font-bold"
                  >
                    <Upload className="w-4 h-4" />
                    Load local subtitle (.srt / .vtt)
                  </button>
                </div>
              )}

              {/* Playback Speed Menu */}
              {activeMenu === 'speed' && (
                <div className="space-y-1.5">
                  {SPEED_OPTIONS.map((rate) => {
                    const active = rate === playbackRate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => {
                          setPlaybackRate(rate);
                          setActiveMenu(null);
                          showToast(`Speed: ${rate}×`);
                        }}
                        className={cn(
                          'w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between text-left tabular-nums',
                          active ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                        )}
                      >
                        <span className="text-sm font-semibold">{rate}×</span>
                        {active && <Check className="w-4 h-4 text-[#00E084]" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Episodes & Seasons Picker */}
              {activeMenu === 'episodes' && seriesDetail && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {seriesDetail.seasons.map((s) => (
                      <button
                        key={s.season}
                        type="button"
                        onClick={() => setPickerSeason(s.season)}
                        className={cn(
                          'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border',
                          pickerSeason === s.season
                            ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                            : 'bg-[#1A2029] text-[#9AA3B2] border-white/[0.06]'
                        )}
                      >
                        Season {s.season}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    {currentSeasonObj?.episodes.map((ep) => {
                      const isCurrent = ep.season === seasonParam && ep.episode === episodeParam;
                      return (
                        <button
                          key={`${ep.season}-${ep.episode}`}
                          type="button"
                          onClick={() => {
                            setActiveMenu(null);
                            navigate(
                              getWatchSeriesHref({
                                seriesId: seriesDetail.id,
                                season: ep.season,
                                episode: ep.episode,
                                subjectId: ep.subjectId || seriesDetail.subjectId || activeSubjectId,
                                title: seriesDetail.title,
                                episodeTitle: ep.title,
                              }),
                              { replace: true }
                            );
                          }}
                          className={cn(
                            'w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left',
                            isCurrent ? 'bg-[#0A3323] text-[#00E084]' : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                          )}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">
                              {formatEpCode(ep.season, ep.episode)} · {ep.title}
                            </p>
                            {ep.durationSec && (
                              <p className="text-[11px] text-[#6B7382] tabular-nums">
                                {formatRuntimeMinutes(ep.durationSec)}
                              </p>
                            )}
                          </div>
                          {isCurrent && <Check className="w-4 h-4 text-[#00E084] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Details Dialog */}
              {activeMenu === 'details' && (
                <div className="space-y-3 text-sm text-[#9AA3B2]">
                  <p className="font-display text-lg font-bold text-[#F5F7FA]">{displayTitle}</p>
                  <p className="text-xs">
                    {[
                      playData?.catalog?.year,
                      playData?.language,
                      playData?.catalog?.industry,
                      playData?.catalog?.genre,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="leading-relaxed">
                    {playData?.catalog?.overview || 'No synopsis available for this title.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inline Portrait Below-Video Info & Action Strip */}
      {!isFullscreen && (
        <div className="flex-1 w-full max-w-6xl mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-14 space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F5F7FA]">
                {displayTitle}
              </h1>
              {epCode && (
                <span className="px-2 py-0.5 rounded-md bg-[#0A3323] border border-[#00E084]/40 text-xs font-bold text-[#00E084] tabular-nums">
                  {epCode}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-[#9AA3B2]">
              {[
                playData?.catalog?.year,
                playData?.language,
                playData?.catalog?.industry,
                activeStream?.quality,
                episodeTitleParam || null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {playData?.catalog?.overview && (
              <p className="text-sm text-[#9AA3B2] leading-relaxed line-clamp-2 max-w-3xl">
                {playData.catalog.overview}
              </p>
            )}
          </div>

          {/* Action Strip */}
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {isSeries && seriesDetail && (
              <ActionButton icon={ListVideo} label="Episodes" onClick={() => setActiveMenu('episodes')} />
            )}
            <ActionButton
              icon={Globe}
              label="Languages"
              badge={mergedDubs.length > 1 ? String(mergedDubs.length) : undefined}
              onClick={() => setActiveMenu('languages')}
            />
            <ActionButton
              icon={Subtitles}
              label="Subtitles"
              active={Boolean(activeCaptionUrl)}
              onClick={() => setActiveMenu('subtitles')}
            />
            <ActionButton
              icon={Settings}
              label={activeStream?.quality || 'Quality'}
              onClick={() => setActiveMenu('quality')}
            />
            <ActionButton
              icon={Gauge}
              label={`${playbackRate}×`}
              active={playbackRate !== 1.0}
              onClick={() => setActiveMenu('speed')}
            />
            <ActionButton icon={Info} label="Details" onClick={() => setActiveMenu('details')} />
          </div>

          {/* More Like This Recommendations Grid */}
          {recommendations.length > 0 && (
            <section className="space-y-4 pt-2">
              <h2 className="font-display text-lg font-bold text-[#F5F7FA]">More Like This</h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 sm:gap-4">
                {recommendations.map((item) => (
                  <PosterCard key={`${item.type}-${item.id}`} item={item} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  badge,
  active = false,
  onClick,
}: {
  icon: typeof Globe;
  label: string;
  badge?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'min-h-[44px] px-4 rounded-xl border flex items-center gap-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors',
        active
          ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
          : 'bg-[#13171D] text-[#F5F7FA] border-white/[0.06] hover:border-[#00E084]/35'
      )}
    >
      <Icon className={cn('w-4 h-4', active ? 'text-[#00E084]' : 'text-[#9AA3B2]')} />
      <span>{label}</span>
      {badge && (
        <span className="px-1.5 py-0.5 rounded bg-[#0A3323] text-[#00E084] text-[10px] font-bold tabular-nums">
          {badge}
        </span>
      )}
    </button>
  );
}
