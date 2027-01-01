import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { PreferredQuality } from '../types';
import { api } from '../lib/api';
import {
  getPreferences,
  qualityDisplayLabel,
  setPreferredQuality,
  setSubtitlesEnabled,
} from '../lib/preferences';
import { cn } from '../lib/utils';

const QUALITY_OPTIONS: Array<{ value: PreferredQuality; label: string; desc: string }> = [
  { value: 'auto', label: 'Auto', desc: 'Best available resolution' },
  { value: '1080', label: '1080P', desc: 'Full HD clarity' },
  { value: '720', label: '720P', desc: 'Balanced HD quality' },
  { value: '480', label: '480P', desc: 'Data-saving standard' },
  { value: '360', label: '360P', desc: 'Fastest on slow networks' },
];

export function SettingsPage() {
  const navigate = useNavigate();
  const [subsEnabled, setSubsEnabled] = useState(() => getPreferences().subtitlesEnabled);
  const [quality, setQuality] = useState<PreferredQuality>(() => getPreferences().preferredQuality);
  const [qualityModalOpen, setQualityModalOpen] = useState(false);
  const [imageCacheSize, setImageCacheSize] = useState<string>('Clear');
  const [isClearingStream, setIsClearingStream] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Estimate browser Cache API / Storage usage
  const refreshCacheEstimate = useCallback(async () => {
    try {
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        const bytes = est.usage ?? 0;
        if (bytes > 1024 * 1024) {
          setImageCacheSize(`${Math.max(1, Math.round(bytes / (1024 * 1024)))}MB`);
          return;
        }
        if (bytes > 1024) {
          setImageCacheSize(`${Math.max(1, Math.round(bytes / 1024))}KB`);
          return;
        }
      }
    } catch {
      // ignore
    }
    setImageCacheSize('Clear');
  }, []);

  useEffect(() => {
    void refreshCacheEstimate();
  }, [refreshCacheEstimate]);

  // Close quality dialog with Escape
  useEffect(() => {
    if (!qualityModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQualityModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [qualityModalOpen]);

  const handleToggleSubtitles = () => {
    const next = !subsEnabled;
    setSubsEnabled(next);
    setSubtitlesEnabled(next);
    showToast(next ? 'Subtitles enabled by default' : 'Subtitles turned off by default');
  };

  const handleSelectQuality = (q: PreferredQuality) => {
    setQuality(q);
    setPreferredQuality(q);
    setQualityModalOpen(false);
    showToast(`Preferred quality set to ${qualityDisplayLabel(q)}`);
  };

  const handleClearImageCache = async () => {
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {
      // ignore
    }
    api.clearClientCache();
    await refreshCacheEstimate();
    showToast('Image cache cleared');
  };

  const handleClearStreamCache = async () => {
    setIsClearingStream(true);
    try {
      await api.clearServerCache();
      showToast('Stream cache cleared');
    } catch {
      showToast('Could not clear stream cache');
    } finally {
      setIsClearingStream(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA] pb-16">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-[#0A0D10]/92 backdrop-blur-md border-b border-white/[0.05]">
        <div className="max-w-[600px] mx-auto px-3 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-11 h-11 rounded-full flex items-center justify-center text-[#F5F7FA] hover:bg-[#1A2029] transition-colors"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <h1 className="font-display text-base font-bold text-[#F5F7FA]">Settings</h1>
          <div className="w-11" aria-hidden="true" />
        </div>
      </header>

      <div className="max-w-[600px] mx-auto px-4 pt-6 space-y-6">
        {/* Playback Section */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-semibold text-[#9AA3B2]">Playback</h2>
          <div className="rounded-2xl bg-[#14181F] border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden">
            {/* Subtitles Switch */}
            <button
              type="button"
              onClick={handleToggleSubtitles}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#1A2029]/60 transition-colors text-left"
              role="switch"
              aria-checked={subsEnabled}
            >
              <div>
                <p className="text-[15px] font-medium text-[#F5F7FA]">Subtitles</p>
                <p className="text-xs text-[#6B7382] mt-0.5">
                  Auto-enable English or first available track
                </p>
              </div>
              <span
                className={cn(
                  'relative w-12 h-7 rounded-full shrink-0 transition-colors duration-200 p-0.5',
                  subsEnabled ? 'bg-[#00E084]' : 'bg-[#28313E]'
                )}
              >
                <span
                  className={cn(
                    'block w-6 h-6 rounded-full bg-white shadow-sm transition-transform duration-200',
                    subsEnabled ? 'translate-x-5' : 'translate-x-0'
                  )}
                />
              </span>
            </button>

            {/* Preferred Quality */}
            <button
              type="button"
              onClick={() => setQualityModalOpen(true)}
              className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#1A2029]/60 transition-colors text-left"
            >
              <span className="text-[15px] font-medium text-[#F5F7FA]">Preferred quality</span>
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#9AA3B2] tabular-nums">
                {qualityDisplayLabel(quality)}
                <ChevronRight className="w-4 h-4 text-[#6B7382]" />
              </span>
            </button>
          </div>
        </section>

        {/* Storage Section */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-semibold text-[#9AA3B2]">Storage</h2>
          <div className="rounded-2xl bg-[#14181F] border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={() => void handleClearImageCache()}
              className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#1A2029]/60 transition-colors text-left"
            >
              <span className="text-[15px] font-medium text-[#F5F7FA]">Clear image cache</span>
              <span className="text-sm text-[#9AA3B2] tabular-nums">{imageCacheSize}</span>
            </button>

            <button
              type="button"
              disabled={isClearingStream}
              onClick={() => void handleClearStreamCache()}
              className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#1A2029]/60 disabled:opacity-60 transition-colors text-left"
            >
              <span className="text-[15px] font-medium text-[#F5F7FA]">Clear stream cache</span>
              <span className="text-sm text-[#9AA3B2]">
                {isClearingStream ? 'Clearing...' : 'Clear'}
              </span>
            </button>
          </div>
        </section>

        {/* About Section */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-semibold text-[#9AA3B2]">About</h2>
          <div className="rounded-2xl bg-[#14181F] border border-white/[0.06] overflow-hidden">
            <div className="min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-4">
              <span className="text-[15px] font-medium text-[#F5F7FA]">Version</span>
              <span className="text-sm text-[#9AA3B2] tabular-nums">1.0.0</span>
            </div>
          </div>
        </section>
      </div>

      {/* Quality Picker Dialog */}
      {qualityModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setQualityModalOpen(false)}
        >
          <div
            className="w-full max-w-sm max-h-[75vh] overflow-y-auto rounded-2xl bg-[#14181F] border border-white/10 shadow-2xl p-4 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2">
              <h3 className="font-display text-base font-bold text-[#F5F7FA]">Preferred quality</h3>
              <button
                type="button"
                onClick={() => setQualityModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-[#1A2029] text-[#9AA3B2] hover:text-[#F5F7FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {QUALITY_OPTIONS.map((opt) => {
              const active = opt.value === quality;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectQuality(opt.value)}
                  className={cn(
                    'w-full px-3.5 py-3 rounded-xl flex items-center justify-between gap-3 text-left transition-colors',
                    active
                      ? 'bg-[#0A3323] text-[#00E084]'
                      : 'hover:bg-[#1A2029] text-[#F5F7FA]'
                  )}
                >
                  <div>
                    <p className="text-sm font-semibold">{opt.label}</p>
                    <p className={cn('text-xs mt-0.5', active ? 'text-[#00E084]/80' : 'text-[#6B7382]')}>
                      {opt.desc}
                    </p>
                  </div>
                  {active && <Check className="w-4 h-4 text-[#00E084] shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Floating Bottom Confirmation Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#19222B] border border-[#00E084]/40 shadow-2xl flex items-center gap-2 text-sm font-medium text-[#F5F7FA] whitespace-nowrap">
          <Check className="w-4 h-4 text-[#00E084] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
