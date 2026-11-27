import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { LegalPage } from './pages/LegalPage';
import { SharePage } from './pages/SharePage';
import { ByteDownNative, isNativeApp } from './utils/nativeInstagram';

interface RouteLocation {
  pathname: string;
  search: string;
}

function readLocation(): RouteLocation {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

export default function App() {
  const [route, setRoute] = useState<RouteLocation>(() => readLocation());

  const navigate = useCallback((to: string) => {
    const parsed = new URL(to, window.location.origin);
    const nextUrl = parsed.pathname + parsed.search;
    if (parsed.pathname !== window.location.pathname || parsed.search !== window.location.search) {
      window.history.pushState({}, '', nextUrl);
    }
    setRoute({ pathname: parsed.pathname, search: parsed.search });
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(readLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const page =
      route.pathname === '/share'
        ? 'share'
        : route.pathname === '/privacy' || route.pathname === '/terms'
          ? 'legal'
          : 'home';
    document.body.setAttribute('data-page', page);
  }, [route.pathname]);

  useEffect(() => {
    if (!isNativeApp() && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  // Native Android/iOS Share Menu listener: auto-opens /share and starts download
  useEffect(() => {
    if (!isNativeApp()) return;

    document.documentElement.classList.add('inst');

    const openSharedText = (sharedText: string | undefined) => {
      const trimmed = (sharedText || '').trim();
      if (!trimmed) return;
      navigate('/share?src=share&url=' + encodeURIComponent(trimmed));
    };

    let shareListener: { remove: () => Promise<void> } | null = null;
    let urlOpenListener: { remove: () => Promise<void> } | null = null;

    if (Capacitor.isPluginAvailable('ByteDownNative')) {
      ByteDownNative.getPendingShare()
        .then((res) => {
          if (res?.text) openSharedText(res.text);
        })
        .catch(() => {});

      ByteDownNative.addListener('shareReceived', (ev) => {
        if (ev?.text) openSharedText(ev.text);
      })
        .then((handle) => {
          shareListener = handle;
        })
        .catch(() => {});
    }

    CapApp.addListener('appUrlOpen', (ev) => {
      if (ev?.url && /instagram\.com|instagr\.am/i.test(ev.url)) {
        openSharedText(ev.url);
      }
    })
      .then((handle) => {
        urlOpenListener = handle;
      })
      .catch(() => {});

    return () => {
      void shareListener?.remove();
      void urlOpenListener?.remove();
    };
  }, [navigate]);

  if (route.pathname === '/share') {
    return <SharePage search={route.search} onNavigate={navigate} />;
  }

  if (route.pathname === '/privacy') {
    return <LegalPage kind="privacy" onNavigate={navigate} />;
  }

  if (route.pathname === '/terms') {
    return <LegalPage kind="terms" onNavigate={navigate} />;
  }

  return <HomePage onNavigate={navigate} />;
}
