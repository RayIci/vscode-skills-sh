import { useEffect, useRef, useState, type RefObject } from "react";

const failureTimeout = 60_000;
const parallelRequests = 3;

export function pollMissingMetric<T>(signal: AbortSignal, read: () => Promise<T>, onValue: (value: T) => void,
  shouldRetry: (value: T) => boolean, unavailable: T) {
  let timer: number | undefined;
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
  async function load() {
    if (signal.aborted) return;
    const value = await read().catch(() => unavailable);
    if (signal.aborted) return;
    onValue(value);
    if (shouldRetry(value)) timer = window.setTimeout(load, failureTimeout);
  }
  void load();
}

export function useVisibleMetrics<T>(
  container: RefObject<HTMLElement | null>,
  enabled: boolean,
  revision: string,
  fetchMetric: (key: string, signal: AbortSignal) => Promise<T>,
  retryMetric: (value: T) => boolean,
  unavailable: T,
) {
  const [values, setValues] = useState<Record<string, T>>({});
  const cache = useRef(new Map<string, { expiry: number }>());
  const request = useRef(fetchMetric);
  const retry = useRef(retryMetric);
  const fallback = useRef(unavailable);
  request.current = fetchMetric;
  retry.current = retryMetric;
  fallback.current = unavailable;

  useEffect(() => {
    if (!enabled || !container.current) return;
    const controller = new AbortController();
    const visible = new Map<Element, string>();
    const pending = new Set<string>();

    function schedule() {
      const now = Date.now();
      for (const key of new Set(visible.values())) {
        if (pending.size >= parallelRequests) break;
        if (pending.has(key) || (cache.current.get(key)?.expiry ?? 0) > now) continue;
        pending.add(key);
        const settle = (value: T) => {
          if (controller.signal.aborted) return;
          pending.delete(key);
          cache.current.set(key, {
            expiry: retry.current(value) ? Date.now() + failureTimeout : Infinity,
          });
          setValues((previous) => ({ ...previous, [key]: value }));
          schedule();
        };
        void request.current(key, controller.signal).then(settle, () => settle(fallback.current));
      }
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.metricKey;
        if (entry.isIntersecting && key) visible.set(entry.target, key);
        else visible.delete(entry.target);
      }
      schedule();
    }, { threshold: 0.15 });
    for (const element of container.current.querySelectorAll("[data-metric-key]")) observer.observe(element);
    const timer = window.setInterval(schedule, failureTimeout);
    return () => {
      observer.disconnect();
      controller.abort();
      window.clearInterval(timer);
    };
  }, [container, enabled, revision]);

  return values;
}
