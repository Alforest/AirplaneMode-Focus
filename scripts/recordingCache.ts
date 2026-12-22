type Entry = { payload: unknown; expiresAt: number };
const maxEntries = 64;
const maxPayloadBytes = 2_000_000;

export class RecordingRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function createRecordingCache(env: Record<string, string>, reserveRequest: () => boolean) {
  const url = env.SUPABASE_PREMIUM_CACHE_URL || env.VITE_SUPABASE_URL;
  const key = env.SUPABASE_PREMIUM_CACHE_SECRET_KEY;
  const memory = new Map<string, Entry>();
  const pending = new Map<string, Promise<unknown>>();

  async function rpc(operation: 'read' | 'write', args: object) {
    if (!url || !key) return;
    try {
      const target = new URL(`/rest/v1/rpc/${operation}_premium_recording_cache`, url);
      if (target.protocol !== 'https:') return;
      const response = await fetch(target, {
        method: 'POST',
        headers: { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(1800),
        redirect: 'error',
      });
      if (operation === 'read' && response.ok) return response.json();
    } catch { /* The aviation provider is still usable if the cache is unavailable. */ }
  }

  function remember(cacheKey: string, entry: Entry) {
    memory.delete(cacheKey);
    memory.set(cacheKey, entry);
    if (memory.size > maxEntries) memory.delete(memory.keys().next().value!);
  }

  function has(cacheKey: string) {
    return (memory.get(cacheKey)?.expiresAt ?? 0) > Date.now() || pending.has(cacheKey);
  }

  function load(cacheKey: string, upstream: URL, apiKey: string, ttl: number): Promise<unknown> {
    const entry = memory.get(cacheKey);
    if (entry && entry.expiresAt > Date.now()) return Promise.resolve(entry.payload);
    const existing = pending.get(cacheKey);
    if (existing) return existing;

    const task = (async () => {
      const saved = await rpc('read', { p_key: cacheKey }).catch(() => undefined);
      const expiry = Date.parse(saved?.expires_at);
      if (saved?.payload && expiry > Date.now()) {
        remember(cacheKey, { payload: saved.payload, expiresAt: expiry });
        return saved.payload;
      }
      if (!reserveRequest()) throw new RecordingRequestError(429, 'Wait a few seconds and try again.');
      const response = await fetch(upstream, {
        headers: { 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      if (response.status === 404) throw new RecordingRequestError(404, 'No observation found.');
      if (response.status === 429) throw new RecordingRequestError(429, 'FlyItalyADSB rate limit reached.');
      if (response.status === 403) throw new RecordingRequestError(403, 'FlyItalyADSB rejected this lookup. Check your plan limits.');
      if (!response.ok) throw new RecordingRequestError(502, 'FlyItalyADSB is unavailable.');
      const payload = await response.json();
      const usable = cacheKey.startsWith('track:') ? Array.isArray(payload?.trace) : Array.isArray(payload?.flights);
      if (usable) {
        remember(cacheKey, { payload, expiresAt: Date.now() + ttl });
        if (key && Buffer.byteLength(JSON.stringify(payload)) <= maxPayloadBytes) {
          await rpc('write', { p_key: cacheKey, p_payload: payload });
        }
      }
      return payload;
    })().finally(() => pending.delete(cacheKey));
    pending.set(cacheKey, task);
    return task;
  }

  return { has, load };
}
