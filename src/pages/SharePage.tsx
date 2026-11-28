import {
  Check,
  ClipboardPaste,
  Download,
  Play,
  Plus,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrandHeader } from '../components/BrandHeader';
import { ProgressRing } from '../components/ProgressRing';
import { triggerBrowserDownload } from '../utils/deviceSave';
import {
  downloadMediaNative,
  isNativeApp,
  resolveInstagramNative,
} from '../utils/nativeInstagram';

interface MediaItem {
  id: string;
  type: 'video' | 'image';
  filename: string;
  downloadUrl: string;
  thumbUrl: string;
  width?: number;
  height?: number;
}

interface ResolveResponse {
  shortcode: string;
  kind: 'reel' | 'post' | 'carousel';
  author: string;
  caption: string;
  items: MediaItem[];
}

interface SavedLinkInfo {
  href: string;
  filename: string;
  isObjectUrl: boolean;
  savedPathLabel: string;
  usedNativeFolder: boolean;
}

type StageState = 'idle' | 'loading' | 'pick' | 'done' | 'error';

interface SharePageProps {
  search: string;
  onNavigate: (path: string) => void;
}

const STREAM_BLOB_MAX_BYTES = 100 * 1024 * 1024;

function getIncomingLink(search: string): string {
  const params = new URLSearchParams(search);
  const direct = params.get('url') || params.get('text') || params.get('title') || '';
  return direct.trim();
}

export function SharePage({ search, onNavigate }: SharePageProps) {
  const incomingUrl = getIncomingLink(search);

  const [state, setState] = useState<StageState>(incomingUrl ? 'loading' : 'idle');
  const [progress, setProgress] = useState(0.2);
  const [heading, setHeading] = useState(incomingUrl ? 'Fetching reel…' : 'Paste a link');
  const [sub, setSub] = useState(
    incomingUrl ? 'Connecting to Instagram…' : 'Paste any public Instagram reel or post link.'
  );
  const [inputLink, setInputLink] = useState(incomingUrl);
  const [pasted, setPasted] = useState(false);
  const [resolved, setResolved] = useState<ResolveResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastDownloadLinks, setLastDownloadLinks] = useState<SavedLinkInfo[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const pasteTimerRef = useRef<number | null>(null);

  const revokeObjectUrls = useCallback(() => {
    for (const u of objectUrlsRef.current) {
      URL.revokeObjectURL(u);
    }
    objectUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      revokeObjectUrls();
      if (pasteTimerRef.current) window.clearTimeout(pasteTimerRef.current);
    };
  }, [revokeObjectUrls]);

  const downloadSingleItemWeb = useCallback(
    async (
      item: MediaItem,
      signal: AbortSignal,
      onItemProgress: (ratio: number) => void
    ): Promise<SavedLinkInfo> => {
      const response = await fetch(item.downloadUrl, { signal });
      if (!response.ok) {
        let errMsg = 'Could not download file.';
        try {
          const data = await response.json();
          if (typeof data?.error === 'string') errMsg = data.error;
        } catch {
          // Ignore parse error
        }
        throw new Error(errMsg);
      }

      const contentLength = Number(response.headers.get('content-length') || '0');
      const contentType =
        response.headers.get('content-type') || (item.type === 'video' ? 'video/mp4' : 'image/jpeg');

      if (contentLength > STREAM_BLOB_MAX_BYTES || !response.body) {
        onItemProgress(1);
        triggerBrowserDownload(item.downloadUrl, item.filename);
        return {
          href: item.downloadUrl,
          filename: item.filename,
          isObjectUrl: false,
          savedPathLabel: item.filename,
          usedNativeFolder: false,
        };
      }

      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (contentLength > 0) {
            onItemProgress(Math.min(0.98, received / contentLength));
          } else {
            onItemProgress(Math.min(0.92, 0.25 + Math.log10(received / 1024 + 1) * 0.2));
          }
        }
      }

      const blob = new Blob(chunks, { type: contentType });
      const blobUrl = URL.createObjectURL(blob);
      objectUrlsRef.current.push(blobUrl);
      onItemProgress(1);
      triggerBrowserDownload(blobUrl, item.filename);

      return {
        href: blobUrl,
        filename: item.filename,
        isObjectUrl: true,
        savedPathLabel: item.filename,
        usedNativeFolder: false,
      };
    },
    []
  );

  const downloadItems = useCallback(
    async (items: MediaItem[], meta: ResolveResponse) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      revokeObjectUrls();
      setLastDownloadLinks([]);

      setState('loading');
      setProgress(0.35);

      const authorLabel = meta.author ? `@${meta.author}` : '';
      const total = items.length;
      const savedLinks: SavedLinkInfo[] = [];
      const nativeMode = isNativeApp();

      try {
        for (let i = 0; i < total; i++) {
          if (controller.signal.aborted) return;
          const item = items[i];
          setHeading(total > 1 ? `Downloading ${i + 1} of ${total}…` : 'Downloading…');
          setSub(
            authorLabel
              ? `${authorLabel}${meta.caption ? ' · ' + meta.caption : ''}`
              : meta.caption || item.filename
          );

          const baseFraction = i / total;
          const onItemProgress = (itemRatio: number) => {
            const combined = baseFraction + itemRatio / total;
            setProgress(0.35 + combined * 0.65);
          };

          if (nativeMode) {
            const nativeRes = await downloadMediaNative(item, onItemProgress);
            savedLinks.push({
              href: '',
              filename: item.filename,
              isObjectUrl: false,
              savedPathLabel: nativeRes.savedPathLabel,
              usedNativeFolder: true,
            });
          } else {
            const saved = await downloadSingleItemWeb(item, controller.signal, onItemProgress);
            savedLinks.push(saved);
            if (i < total - 1) {
              await new Promise((r) => setTimeout(r, 380));
            }
          }
        }

        setProgress(1);
        setLastDownloadLinks(savedLinks);
        setState('done');
        setHeading(total > 1 ? `Saved ${total} items` : 'Saved to device');
        const usedNative = savedLinks.some((s) => s.usedNativeFolder);
        setSub(
          total > 1
            ? `${authorLabel ? authorLabel + ' · ' : ''}${
                usedNative ? 'Saved in Downloads/ByteDown' : 'Check your Downloads folder'
              }`
            : `${authorLabel ? authorLabel + ' · ' : ''}${
                savedLinks[0]?.savedPathLabel || items[0].filename
              }`
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Download failed. Please try again.';
        setState('error');
        setHeading('Couldn’t download');
        setSub(msg);
      }
    },
    [downloadSingleItemWeb, revokeObjectUrls]
  );

  const runResolve = useCallback(
    async (targetUrl: string) => {
      const cleaned = targetUrl.trim();
      if (!cleaned) {
        setState('idle');
        setHeading('Paste a link');
        setSub('Paste any public Instagram reel or post link.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      revokeObjectUrls();

      setState('loading');
      setResolved(null);
      setSelectedIds([]);
      setLastDownloadLinks([]);
      setProgress(0.18);
      setHeading(/\/reels?\//i.test(cleaned) ? 'Fetching reel…' : 'Fetching post…');
      setSub('Connecting to Instagram…');

      const pulseTimer = window.setInterval(() => {
        setProgress((prev) => (prev < 0.42 ? prev + 0.04 : prev));
      }, 280);

      try {
        let data: ResolveResponse;

        if (isNativeApp()) {
          data = await resolveInstagramNative(cleaned);
        } else {
          const res = await fetch('/api/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: cleaned }),
            signal: controller.signal,
          });
          const body = (await res.json()) as ResolveResponse & { error?: string };
          if (!res.ok || !body.items?.length) {
            throw new Error(
              body?.error || 'Couldn’t find media for that link. Make sure the post is public.'
            );
          }
          data = body;
        }

        window.clearInterval(pulseTimer);
        if (controller.signal.aborted) return;

        setResolved(data);
        setProgress(0.45);

        if (data.items.length > 1) {
          setSelectedIds(data.items.map((item) => item.id));
          setState('pick');
          setHeading('Choose items');
          setSub(
            data.author
              ? `@${data.author} · ${data.items.length} items`
              : `${data.items.length} items in this post`
          );
          return;
        }

        await downloadItems(data.items, data);
      } catch (err) {
        window.clearInterval(pulseTimer);
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Couldn’t download from that link. Make sure it is public.';
        setState('error');
        setHeading('Couldn’t download');
        setSub(msg);
      }
    },
    [downloadItems, revokeObjectUrls]
  );

  useEffect(() => {
    setInputLink(incomingUrl);
    if (incomingUrl) {
      void runResolve(incomingUrl);
    } else {
      setState('idle');
      setHeading('Paste a link');
      setSub('Paste any public Instagram reel or post link.');
    }
  }, [incomingUrl, runResolve]);

  const handlePasteFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const val = inputLink.trim();
    if (!val) {
      inputRef.current?.focus();
      return;
    }
    const nextPath = '/share?src=paste&url=' + encodeURIComponent(val);
    if (nextPath === `/share${search}`) {
      void runResolve(val);
    } else {
      onNavigate(nextPath);
    }
  };

  const handleClipboardPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setInputLink(text);
        setPasted(true);
        if (pasteTimerRef.current) window.clearTimeout(pasteTimerRef.current);
        pasteTimerRef.current = window.setTimeout(() => setPasted(false), 1600);
        return;
      }
    } catch {
      // Clipboard may be restricted; focus field for manual paste
    }
    inputRef.current?.focus();
  };

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleAll = () => {
    if (!resolved) return;
    if (selectedIds.length === resolved.items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(resolved.items.map((item) => item.id));
    }
  };

  const handleDownloadSelected = () => {
    if (!resolved) return;
    const chosen = resolved.items.filter((item) => selectedIds.includes(item.id));
    if (chosen.length === 0) return;
    void downloadItems(chosen, resolved);
  };

  const handleSaveAgain = () => {
    lastDownloadLinks.forEach((dl, idx) => {
      if (!dl.href) return;
      setTimeout(() => {
        triggerBrowserDownload(dl.href, dl.filename);
      }, idx * 350);
    });
  };

  const handleAnother = () => {
    setInputLink('');
    onNavigate('/share');
  };

  const hasWebReplayLinks = lastDownloadLinks.some((dl) => Boolean(dl.href));

  return (
    <div className="page-shell share-shell">
      <BrandHeader isHome={false} onNavigate={onNavigate} />

      <main className={state === 'pick' ? 'share-main is-pick' : 'share-main'}>
        <section className="glass-deck share-card enter-up" aria-live="polite">
          {state !== 'pick' ? <ProgressRing state={state} progress={progress} /> : null}

          <h1 className="share-title" key={`${state}-${heading}`}>
            {heading}
          </h1>
          {sub ? <p className="share-sub">{sub}</p> : null}

          {state === 'pick' && resolved && resolved.items.length > 1 ? (
            <div className="picker-wrap" aria-label="Choose carousel items">
              <div className="picker-head">
                <span className="picker-count">
                  {selectedIds.length} of {resolved.items.length} selected
                </span>
                <button type="button" className="btn-ghost-sm" onClick={handleToggleAll}>
                  {selectedIds.length === resolved.items.length ? 'Deselect all' : 'Select all'}
                </button>
              </div>

              <div className="picker-grid">
                {resolved.items.map((item, idx) => {
                  const isSelected = selectedIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={isSelected ? 'pick-tile is-selected' : 'pick-tile'}
                      aria-pressed={isSelected}
                      aria-label={`${item.type === 'video' ? 'Video' : 'Photo'} ${idx + 1}`}
                      onClick={() => toggleSelectItem(item.id)}
                    >
                      <img
                        src={item.thumbUrl}
                        alt={`Slide ${idx + 1}`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      <span className="pick-check" aria-hidden="true">
                        {isSelected ? <Check size={14} strokeWidth={3} /> : null}
                      </span>
                      {item.type === 'video' ? (
                        <span className="pick-video" aria-hidden="true">
                          <Play size={12} fill="#fff" strokeWidth={0} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="picker-sticky">
                <button
                  type="button"
                  className="btn-primary btn-cta"
                  disabled={selectedIds.length === 0}
                  onClick={handleDownloadSelected}
                >
                  <span className="btn-sheen" aria-hidden="true" />
                  <Download className="btn-ico" size={18} strokeWidth={2.5} aria-hidden="true" />
                  <span>
                    {selectedIds.length === 0
                      ? 'Select at least 1 item'
                      : `Download ${selectedIds.length} ${selectedIds.length === 1 ? 'item' : 'items'}`}
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {state === 'error' ? (
            <div className="share-actions">
              <button
                type="button"
                className="btn-primary btn-cta"
                onClick={() => void runResolve(inputLink || incomingUrl)}
              >
                <span className="btn-sheen" aria-hidden="true" />
                <RefreshCw className="btn-ico" size={18} strokeWidth={2.4} aria-hidden="true" />
                <span>Try again</span>
              </button>
            </div>
          ) : null}

          {state === 'done' ? (
            <div className="share-actions">
              <button type="button" className="btn-primary btn-cta" onClick={handleAnother}>
                <span className="btn-sheen" aria-hidden="true" />
                <Plus className="btn-ico" size={19} strokeWidth={2.5} aria-hidden="true" />
                <span>Download another</span>
              </button>

              {hasWebReplayLinks ? (
                <button type="button" className="btn-text" onClick={handleSaveAgain}>
                  Tap here if download didn’t start
                </button>
              ) : null}

              <button type="button" className="btn-text" onClick={() => onNavigate('/')}>
                Back to home
              </button>
            </div>
          ) : null}

          {state === 'idle' || state === 'error' ? (
            <form
              className="dl-form share-form"
              autoComplete="off"
              noValidate
              onSubmit={handlePasteFormSubmit}
            >
              <div className="input-glass">
                <input
                  ref={inputRef}
                  type="url"
                  inputMode="url"
                  placeholder="Paste Instagram reel or post link…"
                  aria-label="Instagram link"
                  required
                  value={inputLink}
                  onChange={(e) => setInputLink(e.target.value)}
                />
                {inputLink ? (
                  <button
                    type="button"
                    className="icon-clear"
                    aria-label="Clear link"
                    onClick={() => {
                      setInputLink('');
                      inputRef.current?.focus();
                    }}
                  >
                    <X size={16} strokeWidth={2.5} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={pasted ? 'btn-paste is-pasted' : 'btn-paste'}
                  onClick={handleClipboardPaste}
                >
                  {pasted ? (
                    <>
                      <Check size={15} strokeWidth={2.7} aria-hidden="true" />
                      <span>Pasted</span>
                    </>
                  ) : (
                    <>
                      <ClipboardPaste size={15} strokeWidth={2.3} aria-hidden="true" />
                      <span>Paste</span>
                    </>
                  )}
                </button>
              </div>

              <button className="btn-primary btn-cta" type="submit">
                <span className="btn-sheen" aria-hidden="true" />
                <Download className="btn-ico" size={18} strokeWidth={2.5} aria-hidden="true" />
                <span>Download</span>
              </button>
            </form>
          ) : null}
        </section>

        <a
          className="btn-support share-support"
          href="https://t.me/ByteDown"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="support-ico" aria-hidden="true">
            <Send size={14} strokeWidth={2.3} />
          </span>
          <span>Need help? Telegram support</span>
        </a>
      </main>
    </div>
  );
}
