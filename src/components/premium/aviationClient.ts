import { supabase } from '../../lib/supabase';

export class AviationRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function aviationRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { data } = await supabase?.auth.getSession() ?? {};
  if (!data?.session || options.signal?.aborted) throw new AviationRequestError('Sign in to use this preview.', 401);
  const response = await fetch(`/__preview/aviation/${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${data.session.access_token}` },
  });
  const body = await response.json();
  if (!response.ok) throw new AviationRequestError(typeof body?.error === 'string' ? body.error : 'Aviation preview unavailable.', response.status);
  return body;
}

const ROOM_PARAMETER = 'flightRoom';
const ROOM_STORAGE = 'focusflight-preview-room';

export function readRoomLink(): string | null {
  let id = new URL(window.location.href).searchParams.get(ROOM_PARAMETER);
  if (!id) {
    try { id = sessionStorage.getItem(ROOM_STORAGE); } catch { /* The query parameter can still be used. */ }
  }
  return id && /^[a-f0-9-]{36}$/.test(id) ? id : null;
}

export function roomLink(id: string): string {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set(ROOM_PARAMETER, id);
  return url.toString();
}

export function setRoomLink(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set(ROOM_PARAMETER, id);
  else url.searchParams.delete(ROOM_PARAMETER);
  window.history.replaceState(window.history.state, '', url.toString());
  try {
    if (id) sessionStorage.setItem(ROOM_STORAGE, id);
    else sessionStorage.removeItem(ROOM_STORAGE);
  } catch { /* A URL still works in browsers with storage disabled. */ }
  window.dispatchEvent(new Event('focusflight-preview-room'));
}
