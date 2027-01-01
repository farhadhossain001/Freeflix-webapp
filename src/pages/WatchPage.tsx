import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as dashjs from 'dashjs';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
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
  EpisodeItem,
  PlayResponse,
  SeriesDetailResponse,
  StreamSource,
} from '../types';
import { api } from '../lib/api';
import { getPreferences } from '../lib/preferences';
import {
  cn,
  formatBytes,
  formatDubLabel,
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
  const [searchParams, setSearchParams] = useSearchParams();

  const movieId = searchParams.get('movieId') || undefined;
  const seriesId = searchParams.get('seriesId') || undefined;
  const rawSeason = Number(searchParams.get('season'));
  const rawEpisode = Number(searchParams.get('episode'));
  const seasonParam = Number.isFinite(rawSeason) && rawSeason > 0 ? Math.floor(rawSeason) : undefined;
  const episodeParam = Number.isFinite(rawEpisode) && rawEpisode > 0 ? Math.floor(rawEpisode) : undefined;
  const subjectIdParam = searchParams.get('subjectId') || undefined;
  const titleParam = searchParams.get('title') || '';
  const episodeTitleParam = searchParams.get('episodeTitle') || '';

  const isSeries = Boolean(seriesId);
  const mediaKey = `${isSeries ? 's' : 'm'}:${seriesId || movieId || titleParam}`;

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
  const failedStreamIdsRef = useRef<Set<string>>(new Set());
  const localSubUrlRef = useRef<string | null>(null);
  const loadSeqRef = useRef<number>(0);
  const lastMediaKeyRef = useRef<string>('');
  const skipNextEffectLoadRef = useRef<boolean>(false);
  const playbackRateRef = useRef<number>(1.0);
  const currentTimeRef = useRef<number>(0);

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
  const [isLoadingSeries, setIsLoadingSeries] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [pickerSeason, setPickerSeason] = useState<number>(seasonParam || 1);
  const [recommendations, setRecommendations] = useState<CatalogItem[]>([]);

  // Status state
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshingLink, setIsRefreshingLink] = useState(false);
  const [isSwitchingLanguage, setIsSwitchingLanguage] = useState(false);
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
  const [isHoveringPlayer, setIsHoveringPlayer] = useState(false);
  const [activeMenu, setActiveMenu] = useState<PlayerMenu>(null);

  // Scrubbing, hover preview & HUD state
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState<number>(0);
  const [seekHud, setSeekHud] = useState<string | null>(null);
  const [doubleTapRipple, setDoubleTapRipple] = useState<'left' | 'right' | null>(null);
  const [volumeHud, setVolumeHud] = useState<number | null>(null);
  const [brightnessHud, setBrightnessHud] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  playbackRateRef.current = playbackRate;
  currentTimeRef.current = currentTime;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Cleanup local subtitle blob URL and dash instance on unmount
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
      if (hideOverlayTimerRef.current) {
        window.clearTimeout(hideOverlayTimerRef.current);
      }
    };
  }, []);

  // Overlay auto-hide helper (works in BOTH inline hover & fullscreen modes)
  const scheduleOverlayHide = useCallback(
    (delayMs = 3000) => {
      if (hideOverlayTimerRef.current) {
        window.clearTimeout(hideOverlayTimerRef.current);
        hideOverlayTimerRef.current = null;
      }
      if (isPlaying && !activeMenu && !isScrubbing) {
        hideOverlayTimerRef.current = window.setTimeout(() => {
          setOverlayVisible(false);
        }, delayMs);
      }
    },
    [isPlaying, activeMenu, isScrubbing]
  );

  const revealControls = useCallback(
    (delayMs = 3000) => {
      setOverlayVisible(true);
      if (hideOverlayTimerRef.current) {
        window.clearTimeout(hideOverlayTimerRef.current);
        hideOverlayTimerRef.current = null;
      }
      if (isPlaying && !activeMenu && !isScrubbing) {
        hideOverlayTimerRef.current = window.setTimeout(() => {
          setOverlayVisible(false);
        }, delayMs);
      }
    },
    [isPlaying, activeMenu, isScrubbing]
  );

  useEffect(() => {
    if (!isPlaying || activeMenu || isScrubbing) {
      if (hideOverlayTimerRef.current) {
        window.clearTimeout(hideOverlayTimerRef.current);
        hideOverlayTimerRef.current = null;
      }
      setOverlayVisible(true);
      return;
    }
    if (overlayVisible) {
      scheduleOverlayHide();
    }
    return () => {
      if (hideOverlayTimerRef.current) window.clearTimeout(hideOverlayTimerRef.current);
    };
  }, [overlayVisible, isPlaying, activeMenu, isScrubbing, scheduleOverlayHide]);

  // Track Fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      setOverlayVisible(true);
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

  // Load Series detail helper (safe against stale responses and dub switches)
  const loadSeriesDetail = useCallback(
    async (sid: string, options?: { subjectId?: string; preserveExisting?: boolean }) => {
      setIsLoadingSeries(true);
      setSeriesError(null);
      try {
        const d = await api.getSeriesDetail(sid, {
          subjectId: options?.subjectId,
          title: titleParam || undefined,
        });
        setSeriesDetail((prev) => {
          if (options?.preserveExisting && prev && d.seasons.length === 0 && prev.seasons.length > 0) {
            return prev;
          }
          return d;
        });
        const targetSe = seasonParam || 1;
        if (d.seasons.length > 0) {
          const exists = d.seasons.some((s) => s.season === targetSe);
          setPickerSeason(exists ? targetSe : d.seasons[0].season);
        } else {
          setPickerSeason(targetSe);
        }
      } catch (err) {
        if (!options?.preserveExisting) {
          setSeriesError(err instanceof Error ? err.message : 'Unable to load episodes');
        }
      } finally {
        setIsLoadingSeries(false);
      }
    },
    [seasonParam, titleParam]
  );

  // Resolve playable stream (sequence-guarded against fast clicks)
  const loadPlay = useCallback(
    async (opts?: {
      fresh?: boolean;
      overrideSubjectId?: string;
      preserveTime?: number;
      isLanguageSwitch?: boolean;
    }) => {
      const seq = ++loadSeqRef.current;

      if (opts?.preserveTime && opts.preserveTime > 0) {
        pendingSeekRef.current = opts.preserveTime;
      }

      if (opts?.fresh) {
        setIsRefreshingLink(true);
      } else if (opts?.isLanguageSwitch) {
        setIsSwitchingLanguage(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const res = await api.resolvePlay({
          movieId,
          seriesId,
          season: isSeries ? seasonParam || 1 : undefined,
          episode: isSeries ? episodeParam || 1 : undefined,
          subjectId: opts?.overrideSubjectId ?? subjectIdParam,
          title: titleParam || undefined,
          fresh: opts?.fresh,
        });

        if (seq !== loadSeqRef.current) return;

        setPlayData(res);
        setActiveSubjectId(res.subjectId);
        setStreams(res.streams);
        failedStreamIdsRef.current.clear();

        // Update dub list cleanly: prefer real availableLanguages; never keep stale placeholder entries
        setMergedDubs((prev) => {
          const apiDubs = Array.isArray(res.availableLanguages) ? res.availableLanguages : [];
          if (apiDubs.length > 0) {
            const map = new Map<string, DubOption>();
            for (const d of apiDubs) {
              if (d.subjectId) map.set(d.subjectId, d);
            }
            // Keep any previously known dub from the same title if API omitted it
            for (const d of prev) {
              if (d.subjectId && !map.has(d.subjectId) && d.lanName.toLowerCase() !== 'original') {
                map.set(d.subjectId, d);
              }
            }
            if (res.subjectId && !map.has(res.subjectId)) {
              map.set(res.subjectId, {
                subjectId: res.subjectId,
                lanName: res.language || 'Original Audio',
                lanCode: '',
                original: true,
              });
            }
            return Array.from(map.values());
          }
          if (prev.length > 1) return prev;
          if (res.subjectId) {
            return [
              {
                subjectId: res.subjectId,
                lanName: res.language || 'Original Audio',
                lanCode: '',
                original: /original/i.test(res.language || ''),
              },
            ];
          }
          return prev;
        });

        setCaptions(res.captions);

        // Auto-select preferred browser-safe stream (MP4 H.264 prioritized over DASH HEVC)
        const prefs = getPreferences();
        const chosen = selectPreferredStream(res.streams, prefs.preferredQuality);
        setActiveStream(chosen);

        // Auto-enable English/first subtitle if enabled in Settings
        if (!opts?.isLanguageSwitch && prefs.subtitlesEnabled && res.captions.length > 0) {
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
        if (seq !== loadSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to resolve stream');
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoading(false);
          setIsRefreshingLink(false);
          setIsSwitchingLanguage(false);
        }
      }
    },
    [movieId, seriesId, isSeries, seasonParam, episodeParam, subjectIdParam, titleParam]
  );

  // Initial load on route change
  useEffect(() => {
    const isNewMedia = lastMediaKeyRef.current !== mediaKey;
    lastMediaKeyRef.current = mediaKey;

    if (skipNextEffectLoadRef.current && !isNewMedia) {
      skipNextEffectLoadRef.current = false;
      return;
    }

    autoRecoveredRef.current = false;
    failedStreamIdsRef.current.clear();

    if (isNewMedia) {
      pendingSeekRef.current = 0;
      setMergedDubs([]);
      setSeriesDetail(null);
      setLocalCaption(null);
      setActiveCaptionId(null);
      setPlayData(null);
      setCurrentTime(0);
      setDuration(0);
      setBufferedEnd(0);
    }

    void loadPlay();
  }, [mediaKey, loadPlay]);

  // Keep pickerSeason synced when route seasonParam changes
  useEffect(() => {
    if (seasonParam) {
      setPickerSeason(seasonParam);
    }
  }, [seasonParam]);

  // Load Series detail for inline Episodes section & modal
  useEffect(() => {
    if (!isSeries || !seriesId) return;
    void loadSeriesDetail(seriesId, {
      subjectId: subjectIdParam,
      preserveExisting: lastMediaKeyRef.current === mediaKey,
    });
  }, [isSeries, seriesId, subjectIdParam, mediaKey, loadSeriesDetail]);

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

  // Try next available stream source before re-resolving from server
  const tryFallbackOrRecover = useCallback(
    (reason?: string) => {
      const v = videoRef.current;
      const pos = v?.currentTime || currentTimeRef.current;
      if (activeStream) {
        failedStreamIdsRef.current.add(activeStream.id);
      }

      const remaining = streams.filter((s) => !failedStreamIdsRef.current.has(s.id));
      if (remaining.length > 0) {
        const nextStream = selectPreferredStream(remaining, 'auto') || remaining[0];
        pendingSeekRef.current = pos;
        showToast(reason || `Switching to ${nextStream.quality}…`);
        setActiveStream(nextStream);
        return;
      }

      if (!autoRecoveredRef.current) {
        autoRecoveredRef.current = true;
        showToast('Refreshing stream link…');
        void loadPlay({
          fresh: true,
          overrideSubjectId: activeSubjectId || undefined,
          preserveTime: pos,
        });
        return;
      }

      setIsBuffering(false);
      setError('Stream playback failed. Please try again or pick another quality.');
    },
    [activeStream, streams, activeSubjectId, loadPlay, showToast]
  );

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
      setError(null);

      if (stream.format === 'dash') {
        const player = dashjs.MediaPlayer().create();
        player.initialize(video, sourceUrl, true);
        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          if (pendingSeekRef.current > 0) {
            video.currentTime = pendingSeekRef.current;
            pendingSeekRef.current = 0;
          }
          video.playbackRate = playbackRateRef.current;
        });
        player.on(dashjs.MediaPlayer.events.ERROR, () => {
          tryFallbackOrRecover('Adaptive stream unavailable, trying fallback…');
        });
        dashRef.current = player;
      } else {
        video.src = sourceUrl;
        video.load();
        const attemptPlay = () => {
          if (pendingSeekRef.current > 0 && Number.isFinite(pendingSeekRef.current)) {
            try {
              video.currentTime = pendingSeekRef.current;
            } catch {
              // ignore out-of-range seek
            }
            pendingSeekRef.current = 0;
          }
          video.playbackRate = playbackRateRef.current;
          void video.play().catch(() => {
            setIsPlaying(false);
          });
        };
        video.addEventListener('loadedmetadata', attemptPlay, { once: true });
      }
    },
    [tryFallbackOrRecover]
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

  // Computed current season / episode info & prev/next navigation
  const effectiveSeason = seasonParam || playData?.season || 1;
  const effectiveEpisode = episodeParam || playData?.episode || 1;

  const flatEpisodes = useMemo(() => {
    if (!seriesDetail) return [] as EpisodeItem[];
    return seriesDetail.seasons.flatMap((s) => s.episodes);
  }, [seriesDetail]);

  const currentEpIndex = useMemo(() => {
    if (!isSeries || flatEpisodes.length === 0) return -1;
    return flatEpisodes.findIndex(
      (ep) => ep.season === effectiveSeason && ep.episode === effectiveEpisode
    );
  }, [isSeries, flatEpisodes, effectiveSeason, effectiveEpisode]);

  const prevEpisode = currentEpIndex > 0 ? flatEpisodes[currentEpIndex - 1] : null;
  const nextEpisode =
    currentEpIndex >= 0 && currentEpIndex < flatEpisodes.length - 1
      ? flatEpisodes[currentEpIndex + 1]
      : null;

  const currentEpisodeObj = currentEpIndex >= 0 ? flatEpisodes[currentEpIndex] : null;
  const resolvedEpisodeTitle =
    episodeTitleParam || playData?.episodeTitle || currentEpisodeObj?.title || '';

  const currentSeasonObj =
    seriesDetail?.seasons.find((s) => s.season === pickerSeason) ?? seriesDetail?.seasons[0] ?? null;

  // Navigate to an episode while preserving active language dub
  const goToEpisode = useCallback(
    (ep: EpisodeItem) => {
      if (!seriesId) return;
      setActiveMenu(null);
      const keepSid = activeSubjectId || seriesDetail?.subjectId || ep.subjectId || undefined;
      navigate(
        getWatchSeriesHref({
          seriesId,
          season: ep.season,
          episode: ep.episode,
          subjectId: keepSid,
          title: seriesDetail?.title || playData?.catalog?.title || titleParam || undefined,
          episodeTitle: ep.title,
        }),
        { replace: true }
      );
    },
    [seriesId, activeSubjectId, seriesDetail, playData, titleParam, navigate]
  );

  // Actions
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
    revealControls();
  }, [revealControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.max(0, Math.min(duration || v.duration || 0, v.currentTime + delta));
      v.currentTime = target;
      setCurrentTime(target);
      setDoubleTapRipple(delta < 0 ? 'left' : 'right');
      revealControls();
      window.setTimeout(() => setDoubleTapRipple(null), 500);
    },
    [duration, revealControls]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((m) => !m);
    revealControls();
  }, [revealControls]);

  const toggleFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    if (!container) return;
    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen();
        if (screen.orientation && 'lock' in screen.orientation) {
          try {
            await (screen.orientation as unknown as { lock: (mode: string) => Promise<void> }).lock(
              'landscape'
            );
          } catch {
            // Optional on desktop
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
        case 'n':
          if (nextEpisode) goToEpisode(nextEpisode);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    activeMenu,
    isLocked,
    togglePlay,
    seekBy,
    toggleMute,
    toggleFullscreen,
    activeCaptionId,
    localCaption,
    captions,
    showToast,
    nextEpisode,
    goToEpisode,
  ]);

  // Video error handler: try next stream source before fresh re-resolve
  const handleVideoError = () => {
    tryFallbackOrRecover();
  };

  // Switch stream quality preserving currentTime
  const handleSelectStream = (s: StreamSource) => {
    const pos = videoRef.current?.currentTime || currentTime;
    pendingSeekRef.current = pos;
    failedStreamIdsRef.current.delete(s.id);
    setActiveStream(s);
    setActiveMenu(null);
    showToast(`Quality: ${s.quality}`);
  };

  // Switch audio dub language preserving currentTime and updating URL subjectId
  const handleSelectLanguage = (dub: DubOption) => {
    if (dub.subjectId === activeSubjectId) {
      setActiveMenu(null);
      return;
    }
    const pos = videoRef.current?.currentTime || currentTime;
    setActiveMenu(null);
    showToast(`Switching to ${formatDubLabel(dub.lanName, dub.original)}…`);

    skipNextEffectLoadRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('subjectId', dub.subjectId);
    setSearchParams(nextParams, { replace: true });

    autoRecoveredRef.current = false;
    void loadPlay({
      overrideSubjectId: dub.subjectId,
      preserveTime: pos,
      isLanguageSwitch: true,
    });
    if (isSeries && seriesId) {
      void loadSeriesDetail(seriesId, { subjectId: dub.subjectId, preserveExisting: true });
    }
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

  // Seekbar pointer scrubbing + hover timestamp preview
  const computeScrubTimeAndPct = (clientX: number) => {
    const rect = seekTrackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || duration <= 0) return { time: 0, pct: 0 };
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return { time: ratio * duration, pct: ratio * 100 };
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    setOverlayVisible(true);
    const { time, pct } = computeScrubTimeAndPct(e.clientX);
    setScrubTime(time);
    setHoverPct(pct);
    setHoverTime(time);
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { time, pct } = computeScrubTimeAndPct(e.clientX);
    if (duration > 0) {
      setHoverTime(time);
      setHoverPct(pct);
    }
    if (!isScrubbing) return;
    e.stopPropagation();
    setScrubTime(time);
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    const { time } = computeScrubTimeAndPct(e.clientX);
    if (videoRef.current) videoRef.current.currentTime = time;
    setCurrentTime(time);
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
      revealControls(2600);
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

    // On desktop mouse, clicking the video surface toggles play/pause while keeping controls visible
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      togglePlay();
    } else {
      if (overlayVisible) {
        setOverlayVisible(false);
      } else {
        revealControls();
      }
    }
  };

  const displayTitle = playData?.catalog?.title || seriesDetail?.title || titleParam || 'Loading…';
  const epCode = isSeries ? formatEpCode(effectiveSeason, effectiveEpisode) : null;
  const activeTime = scrubTime ?? currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (activeTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;

  const activeDub = mergedDubs.find((d) => d.subjectId === activeSubjectId);
  const activeLanguageLabel = activeDub
    ? formatDubLabel(activeDub.lanName, activeDub.original)
    : playData?.language
    ? formatDubLabel(playData.language)
    : seriesDetail?.language
    ? formatDubLabel(seriesDetail.language)
    : 'Original Audio';

  const hasCustomSettings =
    playbackRate !== 1.0 || Boolean(activeCaptionUrl) || fitMode !== 'contain' || isMuted;

  const objectFitClass =
    fitMode === 'cover' ? 'object-cover' : fitMode === 'fill' ? 'object-fill' : 'object-contain';

  const controlsShown = overlayVisible || !isPlaying || Boolean(activeMenu) || isScrubbing;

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

      {/* Video Player Container (sticky 16:9 in inline mode, fullscreen when expanded) */}
      <div
        ref={playerContainerRef}
        className={cn(
          'relative bg-black select-none overflow-hidden w-full group/player',
          isFullscreen
            ? 'fixed inset-0 z-50 h-screen w-screen'
            : 'sticky top-0 z-30 aspect-video max-h-[70vh] mx-auto',
          !controlsShown && isHoveringPlayer && isPlaying && !isLocked && 'cursor-none'
        )}
        onTouchStart={handleSurfaceTouchStart}
        onTouchMove={handleSurfaceTouchMove}
        onTouchEnd={handleSurfaceTouchEnd}
        onMouseEnter={() => {
          setIsHoveringPlayer(true);
          revealControls();
        }}
        onMouseMove={() => {
          if (!isHoveringPlayer) setIsHoveringPlayer(true);
          revealControls();
        }}
        onMouseLeave={() => {
          setIsHoveringPlayer(false);
          setHoverTime(null);
          if (isPlaying && !activeMenu && !isScrubbing) {
            if (hideOverlayTimerRef.current) {
              window.clearTimeout(hideOverlayTimerRef.current);
              hideOverlayTimerRef.current = null;
            }
            setOverlayVisible(false);
          }
        }}
      >
        <video
          ref={videoRef}
          playsInline
          crossOrigin="anonymous"
          style={{ filter: `brightness(${brightness})` }}
          className={cn('w-full h-full bg-black transition-[filter] duration-100', objectFitClass)}
          onPlay={() => {
            setIsPlaying(true);
            scheduleOverlayHide();
          }}
          onPause={() => {
            setIsPlaying(false);
            setOverlayVisible(true);
          }}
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
          onEnded={() => {
            setIsPlaying(false);
            setOverlayVisible(true);
            if (nextEpisode) {
              showToast(`Up next: ${formatEpCode(nextEpisode.season, nextEpisode.episode)}`);
            }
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

        {/* Tap / double-tap / desktop click interaction layer */}
        <div
          className="absolute inset-0 z-10"
          onClick={handleSurfaceClick}
        />

        {/* Buffering / Loading Spinner */}
        {(isLoading || isBuffering || isRefreshingLink || isSwitchingLanguage) && !error && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none bg-black/25 gap-2">
            <Loader2 className="w-10 h-10 text-[#00E084] animate-spin" />
            {(isRefreshingLink || isLoading || isSwitchingLanguage) && (
              <span className="text-xs font-medium text-[#F5F7FA] bg-[#0A0D10]/80 px-3 py-1 rounded-full">
                {isSwitchingLanguage
                  ? 'Switching audio language…'
                  : isRefreshingLink
                  ? 'Refreshing stream link…'
                  : 'Loading stream…'}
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
                  failedStreamIdsRef.current.clear();
                  void loadPlay({ fresh: true, overrideSubjectId: activeSubjectId || undefined });
                }}
                className="px-5 py-2 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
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
            controlsShown ? 'opacity-100' : 'opacity-0'
          )}
        >
          {/* Lock Toggle Button (Left Edge Center) */}
          <div
            className={cn(
              'absolute left-3 top-1/2 -translate-y-1/2 flex items-center gap-2',
              controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
            )}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsLocked((l) => !l);
                revealControls();
              }}
              aria-label={isLocked ? 'Unlock controls' : 'Lock controls'}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:border-[#00E084]/50 transition-colors"
            >
              {isLocked ? <Lock className="w-4 h-4 text-[#00E084]" /> : <Unlock className="w-4 h-4" />}
            </button>
            {isLocked && (
              <span className="px-3 py-1 rounded-full bg-black/75 border border-white/15 text-[11px] font-semibold text-white">
                Locked · Tap to unlock
              </span>
            )}
          </div>

          {/* Top Gradient Bar */}
          {!isLocked && (
            <div
              className={cn(
                'bg-gradient-to-b from-black/85 via-black/40 to-transparent px-3 pt-2.5 pb-6 flex items-center justify-between gap-2',
                controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isFullscreen) void toggleFullscreen();
                    else navigate(-1);
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 shrink-0 transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{displayTitle}</p>
                  <p className="text-[11px] text-[#B6BECB] truncate">
                    {[
                      epCode,
                      resolvedEpisodeTitle && resolvedEpisodeTitle !== `Episode ${effectiveEpisode}`
                        ? resolvedEpisodeTitle
                        : null,
                      activeLanguageLabel,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenu('languages');
                  }}
                  aria-label="Audio language"
                  className="hidden sm:inline-flex h-8 px-2.5 rounded-full items-center gap-1.5 text-[11px] font-semibold text-white bg-black/40 hover:bg-white/15 border border-white/10 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5 text-[#00E084]" />
                  <span className="max-w-[96px] truncate">{activeLanguageLabel}</span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenu('speed');
                  }}
                  aria-label="Player settings"
                  className="relative w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors"
                >
                  <Settings className="w-4 h-4" />
                  {hasCustomSettings && (
                    <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#00E084]" />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Center Play/Pause + Quick Seek Controls */}
          {!isLocked && !isBuffering && !isLoading && !isSwitchingLanguage && !error && (
            <div className="flex items-center justify-center gap-6 sm:gap-10 pointer-events-none">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-10);
                }}
                aria-label="Rewind 10 seconds"
                className={cn(
                  'w-11 h-11 rounded-full bg-black/45 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:bg-black/70 hover:border-[#00E084]/60 transition-all active:scale-95',
                  controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                )}
              >
                <RotateCcw className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className={cn(
                  'w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/50 backdrop-blur-sm border border-white/25 flex items-center justify-center text-white hover:bg-[#00E084]/25 hover:border-[#00E084] transition-all active:scale-95',
                  controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                )}
              >
                {isPlaying ? (
                  <Pause className="w-7 h-7 fill-white" />
                ) : (
                  <Play className="w-7 h-7 fill-white ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(10);
                }}
                aria-label="Forward 10 seconds"
                className={cn(
                  'w-11 h-11 rounded-full bg-black/45 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:bg-black/70 hover:border-[#00E084]/60 transition-all active:scale-95',
                  controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                )}
              >
                <RotateCw className="w-5 h-5" />
              </button>
            </div>
          )}

          {/* Bottom Gradient Controls */}
          {!isLocked && (
            <div
              className={cn(
                'bg-gradient-to-t from-black/92 via-black/55 to-transparent px-3 sm:px-4 pt-8 pb-2.5 space-y-1.5',
                controlsShown ? 'pointer-events-auto' : 'pointer-events-none'
              )}
            >
              {/* Row 1: Emerald Seekbar with hover preview tooltip */}
              <div
                ref={seekTrackRef}
                className="relative w-full h-5 flex items-center cursor-pointer touch-none group/seek"
                onPointerDown={handleSeekPointerDown}
                onPointerMove={handleSeekPointerMove}
                onPointerUp={handleSeekPointerUp}
                onPointerCancel={handleSeekPointerUp}
                onMouseLeave={() => {
                  if (!isScrubbing) setHoverTime(null);
                }}
              >
                {/* Hover / scrub timestamp bubble */}
                {(isScrubbing && scrubTime !== null) || hoverTime !== null ? (
                  <div
                    className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-[#00E084] text-[#041A11] text-[10px] font-bold tabular-nums pointer-events-none shadow-md"
                    style={{
                      left: `${Math.min(97, Math.max(3, isScrubbing ? progressPct : hoverPct))}%`,
                    }}
                  >
                    {formatTime(isScrubbing && scrubTime !== null ? scrubTime : hoverTime || 0)}
                  </div>
                ) : null}

                {/* Base track */}
                <div className="relative w-full h-1 group-hover/seek:h-1.5 rounded-full bg-white/25 transition-all">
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
                  className="absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#00E084] shadow-[0_0_10px_rgba(0,224,132,0.85)] ring-2 ring-white/80 pointer-events-none transition-transform group-hover/seek:scale-110"
                  style={{ left: `${progressPct}%` }}
                />
              </div>

              {/* Row 2: Full desktop & mobile bottom transport bar */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlay();
                    }}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/15 shrink-0"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                  </button>

                  {isSeries && prevEpisode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goToEpisode(prevEpisode);
                      }}
                      title={`Previous: ${formatEpCode(prevEpisode.season, prevEpisode.episode)}`}
                      aria-label="Previous episode"
                      className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-white hover:bg-white/15 shrink-0"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>
                  )}

                  {isSeries && nextEpisode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goToEpisode(nextEpisode);
                      }}
                      title={`Next: ${formatEpCode(nextEpisode.season, nextEpisode.episode)}`}
                      aria-label="Next episode"
                      className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/15 shrink-0"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  )}

                  {/* Mute + desktop hover volume slider */}
                  <div className="flex items-center gap-1 group/vol shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleMute();
                      }}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/15"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.stopPropagation();
                        const next = Number(e.target.value);
                        setVolume(next);
                        setIsMuted(next === 0);
                      }}
                      aria-label="Volume"
                      className="hidden sm:block w-16 md:w-20 h-1 accent-[#00E084] cursor-pointer opacity-80 hover:opacity-100"
                    />
                  </div>

                  {/* Time display */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowRemaining((r) => !r);
                    }}
                    title="Toggle remaining time"
                    className="ml-1 text-[11px] font-semibold text-white/90 tabular-nums whitespace-nowrap"
                  >
                    {formatTime(activeTime)}{' '}
                    <span className="text-white/50">/</span>{' '}
                    {showRemaining
                      ? `-${formatTime(Math.max(0, duration - activeTime))}`
                      : formatTime(duration)}
                  </button>
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                  {isSeries && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveMenu('episodes');
                      }}
                      className={cn(
                        'h-7 px-2 rounded-md text-[11px] font-semibold text-white bg-white/10 hover:bg-white/20 items-center gap-1',
                        isFullscreen ? 'inline-flex' : 'hidden md:inline-flex'
                      )}
                    >
                      <ListVideo className="w-3.5 h-3.5 text-[#00E084]" />
                      {epCode || 'Episodes'}
                    </button>
                  )}

                  {isFullscreen && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          cycleFitMode();
                        }}
                        className="h-7 px-2 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                      >
                        {FIT_LABELS[fitMode]}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenu('languages');
                        }}
                        className="h-7 px-2 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                      >
                        {activeLanguageLabel}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('subtitles');
                    }}
                    aria-label="Subtitles"
                    title="Subtitles (C)"
                    className={cn(
                      'h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors',
                      activeCaptionUrl
                        ? 'bg-[#00E084] text-[#041A11]'
                        : 'bg-white/10 hover:bg-white/20 text-white'
                    )}
                  >
                    <Subtitles className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">CC</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu('quality');
                    }}
                    className="h-7 px-2 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-0.5 tabular-nums"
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
                    title="Picture in Picture"
                    className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-white hover:bg-white/15"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFullscreen();
                    }}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                    title="Fullscreen (F)"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/15"
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>
                </div>
              </div>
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
                  {activeMenu === 'details'
                    ? 'Details'
                    : activeMenu === 'episodes'
                    ? 'Seasons & Episodes'
                    : activeMenu === 'languages'
                    ? 'Audio Language'
                    : activeMenu}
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
                      {activeLanguageLabel} (only audio track available).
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
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold truncate">
                              {formatDubLabel(dub.lanName, dub.original)}
                            </span>
                            {dub.lanCode && (
                              <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-white/10 text-[#9AA3B2]">
                                {dub.lanCode}
                              </span>
                            )}
                          </div>
                          {active && <Check className="w-4 h-4 text-[#00E084] shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* Quality Menu */}
              {activeMenu === 'quality' && (
                <div className="space-y-1.5">
                  {streams.length === 0 ? (
                    <p className="text-xs text-[#9AA3B2] py-4 text-center">No stream qualities loaded.</p>
                  ) : (
                    streams.map((s) => {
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
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold">{s.quality}</span>
                            <span
                              className={cn(
                                'px-1.5 py-0.5 rounded text-[10px] font-bold uppercase',
                                s.format === 'dash'
                                  ? 'bg-[#382408] text-[#F59E0B]'
                                  : 'bg-white/10 text-[#9AA3B2]'
                              )}
                            >
                              {s.format === 'dash' ? 'DASH' : 'MP4'}
                            </span>
                            {s.codec && (
                              <span className="text-[10px] uppercase text-[#6B7382]">{s.codec}</span>
                            )}
                            {size && <span className="text-xs text-[#6B7382] tabular-nums">{size}</span>}
                          </div>
                          {active && <Check className="w-4 h-4 text-[#00E084] shrink-0" />}
                        </button>
                      );
                    })
                  )}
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

              {/* Episodes & Seasons Picker Modal */}
              {activeMenu === 'episodes' && (
                <div className="space-y-3">
                  {isLoadingSeries && !seriesDetail ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9AA3B2]">
                      <Loader2 className="w-4 h-4 text-[#00E084] animate-spin" />
                      Loading seasons &amp; episodes…
                    </div>
                  ) : seriesError && !seriesDetail ? (
                    <div className="py-6 text-center space-y-2.5">
                      <p className="text-xs text-[#FB7185]">{seriesError}</p>
                      {seriesId && (
                        <button
                          type="button"
                          onClick={() => void loadSeriesDetail(seriesId, { subjectId: activeSubjectId || subjectIdParam })}
                          className="px-4 py-1.5 rounded-full bg-[#00E084] text-[#041A11] text-xs font-bold"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  ) : seriesDetail && seriesDetail.seasons.length > 0 ? (
                    <>
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                        {seriesDetail.seasons.map((s) => (
                          <button
                            key={s.season}
                            type="button"
                            onClick={() => setPickerSeason(s.season)}
                            className={cn(
                              'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors',
                              pickerSeason === s.season
                                ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                                : 'bg-[#1A2029] text-[#9AA3B2] border-white/[0.06] hover:text-white'
                            )}
                          >
                            Season {s.season} ({s.episodes.length})
                          </button>
                        ))}
                      </div>

                      <div className="space-y-1.5">
                        {currentSeasonObj?.episodes.map((ep) => {
                          const isCurrent =
                            ep.season === effectiveSeason && ep.episode === effectiveEpisode;
                          return (
                            <button
                              key={`${ep.season}-${ep.episode}`}
                              type="button"
                              onClick={() => goToEpisode(ep)}
                              className={cn(
                                'w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors',
                                isCurrent
                                  ? 'bg-[#0A3323] text-[#00E084]'
                                  : 'hover:bg-[#1A2029] text-[#F5F7FA]'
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
                    </>
                  ) : (
                    <p className="text-xs text-[#9AA3B2] py-6 text-center">
                      No episodes found for this series.
                    </p>
                  )}
                </div>
              )}

              {/* Details Dialog */}
              {activeMenu === 'details' && (
                <div className="space-y-3 text-sm text-[#9AA3B2]">
                  <p className="font-display text-lg font-bold text-[#F5F7FA]">{displayTitle}</p>
                  <p className="text-xs">
                    {[
                      playData?.catalog?.year || seriesDetail?.year,
                      activeLanguageLabel,
                      playData?.catalog?.industry || seriesDetail?.industry,
                      playData?.catalog?.genre || seriesDetail?.genre,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="leading-relaxed">
                    {playData?.catalog?.overview ||
                      seriesDetail?.overview ||
                      'No synopsis available for this title.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inline Portrait/Desktop Below-Video Info, Action Strip & Inline Seasons/Episodes */}
      {!isFullscreen && (
        <div className="flex-1 w-full max-w-6xl mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-14 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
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
                  playData?.catalog?.year || seriesDetail?.year,
                  activeLanguageLabel,
                  playData?.catalog?.industry || seriesDetail?.industry,
                  activeStream?.quality,
                  resolvedEpisodeTitle && resolvedEpisodeTitle !== `Episode ${effectiveEpisode}`
                    ? resolvedEpisodeTitle
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {(playData?.catalog?.overview || seriesDetail?.overview) && (
                <p className="text-sm text-[#9AA3B2] leading-relaxed line-clamp-2 max-w-3xl">
                  {playData?.catalog?.overview || seriesDetail?.overview}
                </p>
              )}
            </div>

            {isSeries && (prevEpisode || nextEpisode) && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!prevEpisode}
                  onClick={() => prevEpisode && goToEpisode(prevEpisode)}
                  className="h-9 px-3 rounded-xl bg-[#13171D] border border-white/[0.08] text-xs font-semibold text-[#F5F7FA] hover:border-[#00E084]/40 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={!nextEpisode}
                  onClick={() => nextEpisode && goToEpisode(nextEpisode)}
                  className="h-9 px-3.5 rounded-xl bg-[#0A3323] border border-[#00E084]/40 text-xs font-semibold text-[#00E084] hover:bg-[#0E442E] disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1"
                >
                  Next
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Action Strip */}
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {isSeries && (
              <ActionButton
                icon={ListVideo}
                label={epCode ? `Episodes · ${epCode}` : 'Episodes'}
                badge={
                  seriesDetail?.seasons.length
                    ? `${seriesDetail.seasons.length}S`
                    : undefined
                }
                onClick={() => setActiveMenu('episodes')}
              />
            )}
            <ActionButton
              icon={Globe}
              label={activeLanguageLabel}
              badge={mergedDubs.length > 1 ? String(mergedDubs.length) : undefined}
              active={mergedDubs.length > 1}
              onClick={() => setActiveMenu('languages')}
            />
            <ActionButton
              icon={Subtitles}
              label="Subtitles"
              active={Boolean(activeCaptionUrl)}
              badge={captions.length > 0 ? String(captions.length) : undefined}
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

          {/* Inline Seasons & Episodes Selector for Series */}
          {isSeries && (
            <section className="rounded-2xl bg-[#11151B] border border-white/[0.06] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ListVideo className="w-5 h-5 text-[#00E084]" />
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#F5F7FA]">
                    Seasons &amp; Episodes
                  </h2>
                </div>
                {seriesDetail && (
                  <span className="text-xs text-[#9AA3B2] tabular-nums">
                    {seriesDetail.seasons.length}{' '}
                    {seriesDetail.seasons.length === 1 ? 'Season' : 'Seasons'} ·{' '}
                    {flatEpisodes.length} {flatEpisodes.length === 1 ? 'Episode' : 'Episodes'}
                  </span>
                )}
              </div>

              {isLoadingSeries && !seriesDetail ? (
                <div className="flex items-center gap-2 py-6 text-xs text-[#9AA3B2]">
                  <Loader2 className="w-4 h-4 text-[#00E084] animate-spin" />
                  Loading seasons &amp; episodes…
                </div>
              ) : seriesError && !seriesDetail ? (
                <div className="flex items-center justify-between gap-3 py-4">
                  <p className="text-xs text-[#FB7185]">{seriesError}</p>
                  {seriesId && (
                    <button
                      type="button"
                      onClick={() => void loadSeriesDetail(seriesId, { subjectId: activeSubjectId || subjectIdParam })}
                      className="px-4 py-1.5 rounded-full bg-[#00E084] text-[#041A11] text-xs font-bold shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ) : seriesDetail && seriesDetail.seasons.length > 0 ? (
                <>
                  {/* Season tabs */}
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {seriesDetail.seasons.map((s) => {
                      const active = (currentSeasonObj?.season ?? pickerSeason) === s.season;
                      return (
                        <button
                          key={s.season}
                          type="button"
                          onClick={() => setPickerSeason(s.season)}
                          className={cn(
                            'h-9 px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors',
                            active
                              ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/50'
                              : 'bg-[#181D25] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA] hover:border-white/15'
                          )}
                        >
                          Season {s.season}
                          <span className="ml-1.5 opacity-70 tabular-nums">({s.episodes.length})</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Episode cards grid */}
                  {currentSeasonObj && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 max-h-[320px] overflow-y-auto pr-1">
                      {currentSeasonObj.episodes.map((ep) => {
                        const isCurrent =
                          ep.season === effectiveSeason && ep.episode === effectiveEpisode;
                        const rt = formatRuntimeMinutes(ep.durationSec);
                        return (
                          <button
                            key={`${ep.season}-${ep.episode}`}
                            type="button"
                            onClick={() => goToEpisode(ep)}
                            className={cn(
                              'group p-3 rounded-xl border text-left transition-colors flex flex-col justify-between gap-1.5 min-h-[68px]',
                              isCurrent
                                ? 'bg-[#0A3323] border-[#00E084]/60 text-[#00E084]'
                                : 'bg-[#161B22] border-white/[0.06] text-[#F5F7FA] hover:bg-[#1C232D] hover:border-[#00E084]/35'
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 w-full">
                              <span className="text-xs font-bold tabular-nums">
                                EP {String(ep.episode).padStart(2, '0')}
                              </span>
                              {isCurrent ? (
                                <span className="text-[10px] font-bold uppercase tracking-wide">
                                  Playing
                                </span>
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-[#6B7382] group-hover:text-[#00E084]" />
                              )}
                            </div>
                            <p
                              className={cn(
                                'text-[11px] leading-snug line-clamp-1',
                                isCurrent ? 'text-[#00E084]/90' : 'text-[#9AA3B2]'
                              )}
                            >
                              {ep.title || `Episode ${ep.episode}`}
                              {rt ? ` · ${rt}` : ''}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-[#9AA3B2] py-2">No episodes listed for this series.</p>
              )}
            </section>
          )}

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
