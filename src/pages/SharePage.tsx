import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BatteryGraphic } from '../components/BatteryGraphic';
import { BrandHeader } from '../components/BrandHeader';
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
  const [hold, setHold] = useState(false);
  const [progress, setProgress] = useState(0.2);
  const [heading, setHeading] = useState(incomingUrl ? 'Fetching reel…' : 'Paste a link');
  const [sub, setSub] = useState(
    incomingUrl ? 'Connecting to Instagram…' : 'Paste a public Instagram reel or post link.'
  );
  const [note, setNote] = useState('');
  const [inputLink, setInputLink] = useState(incomingUrl);
  const [resolved, setResolved] = useState<ResolveResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastDownloadLinks, setLastDownloadLinks] = useState<SavedLinkInfo[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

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
      setHold(false);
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
        setHold(total > 1);
        setHeading(total > 1 ? `Downloaded ${total} items` : 'Saved!');
        const usedNative = savedLinks.some((s) => s.usedNativeFolder);
        setSub(
          total > 1
            ? `${authorLabel ? authorLabel + ' · ' : ''}${
                usedNative ? 'Saved to Downloads/ByteDown.' : 'Check your downloads folder.'
              }`
            : `${authorLabel ? authorLabel + ' · ' : ''}${
                savedLinks[0]?.savedPathLabel || items[0].filename
              }`
        );
        setNote('');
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
        setSub('Paste a public Instagram reel or post link.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      revokeObjectUrls();

      setState('loading');
      setHold(false);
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
          // Direct on-device extraction via native CapacitorHttp — zero external server!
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
      setHold(false);
      setHeading('Paste a link');
      setSub('Paste a public Instagram reel or post link.');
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
      if (text) setInputLink(text);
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

  const pctValue = Math.round(progress * 100);
  const hasWebReplayLinks = lastDownloadLinks.some((dl) => Boolean(dl.href));

  return (
    <div className="wrap" data-state={state} data-hold={hold ? 'on' : undefined}>
      <BrandHeader isHome={false} onNavigateHome={() => onNavigate('/')} />

      <main className="stage">
        <div className="stage-glass glass-card">
          <BatteryGraphic progress={state === 'idle' ? undefined : progress} />

          <div className="pct" aria-live="polite">
            {state === 'loading' ? `${pctValue}%` : ''}
          </div>

          <h1 className="sw" key={`${state}-${heading}`}>
            {heading}
          </h1>
          {sub ? <p className="sub">{sub}</p> : null}
          <p className="note">{note}</p>

          {resolved && resolved.items.length > 1 ? (
            <section className="picker" aria-label="Choose carousel items">
              <div className="pk-top">
                <span className="pk-count">
                  {selectedIds.length} of {resolved.items.length} selected
                </span>
                <button type="button" className="pk-all" onClick={handleToggleAll}>
                  {selectedIds.length === resolved.items.length ? 'Deselect all' : 'Select all'}
                </button>
              </div>

              <div className="pk-grid">
                {resolved.items.map((item, idx) => {
                  const isSelected = selectedIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="pk-item"
                      aria-pressed={isSelected}
                      aria-label={`${item.type === 'video' ? 'Video' : 'Photo'} ${idx + 1}`}
                      onClick={() => toggleSelectItem(item.id)}
                    >
                      <img src={item.thumbUrl} alt={`Slide ${idx + 1}`} loading="lazy" />
                      <span className="pk-tick" aria-hidden="true" />
                      {item.type === 'video' ? (
                        <span className="pk-vid" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="pk-bar">
                <button
                  type="button"
                  className="btn primary"
                  disabled={selectedIds.length === 0}
                  onClick={handleDownloadSelected}
                >
                  {selectedIds.length === 0
                    ? 'Select at least 1 item'
                    : `Download ${selectedIds.length} ${selectedIds.length === 1 ? 'item' : 'items'}`}
                </button>
              </div>
            </section>
          ) : null}

          <div className="actions">
            <button
              type="button"
              className="btn primary"
              id="btn-retry"
              onClick={() => void runResolve(inputLink || incomingUrl)}
            >
              Try again
            </button>

            <button
              type="button"
              className="btn primary"
              id="btn-another"
              onClick={handleAnother}
            >
              Download another
            </button>

            {state === 'done' && hasWebReplayLinks ? (
              <button type="button" className="link" onClick={handleSaveAgain}>
                Tap here if download didn’t start
              </button>
            ) : null}

            <button
              type="button"
              className="link"
              id="btn-back"
              onClick={() => onNavigate('/')}
            >
              Back to home
            </button>
          </div>

          <form id="paste-form" autoComplete="off" noValidate onSubmit={handlePasteFormSubmit}>
            <div className="field">
              <input
                ref={inputRef}
                type="url"
                inputMode="url"
                placeholder="Paste the link"
                aria-label="Instagram link"
                required
                value={inputLink}
                onChange={(e) => setInputLink(e.target.value)}
              />
              <button type="button" className="btn" onClick={handleClipboardPaste}>
                Paste
              </button>
            </div>
            <button className="btn primary block go" type="submit">
              Download
            </button>
          </form>
        </div>
      </main>

      <a
        className="support mini"
        href="https://t.me/ByteDown"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className="si">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="#fff"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 3L10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z" />
          </svg>
        </span>
        <b>Need help?</b>
        <small>Telegram support</small>
      </a>
    </div>
  );
}
