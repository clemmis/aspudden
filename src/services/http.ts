export class HttpError extends Error {
  constructor(public status: number, message: string, public retryAfterMs: number | null = null) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Non-recoverable: the poller stops retrying (e.g. Spotify quota restriction, revoked consent). */
export class FatalError extends Error {
  constructor(message: string) { super(message); this.name = 'FatalError'; }
}

export function parseRetryAfter(h: string | null): number | null {
  if (!h) return null;
  const s = Number(h);
  if (isFinite(s)) return Math.max(0, s * 1000);
  const t = Date.parse(h);
  return isNaN(t) ? null : Math.max(0, t - Date.now());
}

/** fetch with a hard timeout. Does not use AbortSignal.timeout/any (too new for old WebViews). */
export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 10_000, outer?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuter = () => ctrl.abort();
  outer?.addEventListener('abort', onOuter);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, credentials: 'omit' });
  } catch (e) {
    if (ctrl.signal.aborted && !outer?.aborted) throw new Error('Tidsgräns överskriden', { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  }
}

export async function getJson<T = unknown>(url: string, signal?: AbortSignal, timeoutMs = 10_000): Promise<T> {
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, timeoutMs, signal);
  if (!res.ok) {
    const msg = res.status === 429 ? 'För många anrop (HTTP 429)' : `HTTP ${res.status}`;
    throw new HttpError(res.status, msg, parseRetryAfter(res.headers.get('Retry-After')) ?? (res.status === 429 ? 60_000 : null));
  }
  return (await res.json()) as T;
}
