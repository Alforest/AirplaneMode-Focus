import { useEffect, useRef } from 'react';
import { track } from '../lib/analytics';

// Count exposure when content enters the viewport, not merely when a dialog mounts.
export function useAnalyticsExposure(event: string, props: Record<string, unknown>, identity: string, ready = true, dwellMs = 0) {
  const element = useRef<HTMLElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const seen = useRef<string>();
  useEffect(() => {
    if (!ready || !element.current || typeof IntersectionObserver === 'undefined') return;
    if (dwellMs && seen.current === identity) return;

    let timer: number | undefined;
    let visible = false;
    let disposed = false;
    const update = () => {
      window.clearTimeout(timer);
      if (disposed || !visible || document.hidden) return;
      timer = window.setTimeout(() => {
        if (disposed || document.hidden || !visible) return;
        seen.current = identity;
        disposed = true;
        observer.disconnect();
        track(event, latest.current);
      }, dwellMs);
    };
    const observer = new IntersectionObserver(entries => {
      if (disposed) return;
      if (!dwellMs) {
        if (entries.some(entry => entry.isIntersecting)) {
          track(event, latest.current);
          observer.disconnect();
        }
        return;
      }
      for (const entry of entries) {
        visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        update();
      }
    }, { threshold: dwellMs ? 0.5 : 0.1 });
    observer.observe(element.current);
    if (dwellMs) document.addEventListener('visibilitychange', update);
    return () => {
      disposed = true;
      observer.disconnect();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [event, identity, ready, dwellMs]);
  return element;
}
