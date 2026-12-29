import { getSupabaseBrowser } from './supabase';

export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
}

async function getAccessToken(): Promise<string> {
  const supabase = getSupabaseBrowser();
  if (!supabase) throw new Error('Supabase is not configured in environment variables');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Please sign in first');
  return token;
}

export const ACTIVE_CLIENT_KEY = 'cs_active_client_id';

export function getActiveClientId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_CLIENT_KEY);
  } catch {
    return null;
  }
}

export function setActiveClientId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) window.localStorage.setItem(ACTIVE_CLIENT_KEY, id);
    else window.localStorage.removeItem(ACTIVE_CLIENT_KEY);
  } catch {
    // ignore
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const base = getApiBaseUrl();
  if (!base) {
    throw new Error('NEXT_PUBLIC_API_URL is not configured in Vercel');
  }

  const token = await getAccessToken();
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const activeClientId = getActiveClientId();
  if (activeClientId && !headers.has('X-Client-Id')) {
    headers.set('X-Client-Id', activeClientId);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${base}${path}`, { ...options, headers });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }

  if (!res.ok) {
    const errObj = json as { error?: string };
    throw new Error(errObj.error || `API request failed (${res.status})`);
  }

  return json as T;
}

export async function apiDownloadFile(path: string, filename: string): Promise<void> {
  const base = getApiBaseUrl();
  if (!base) throw new Error('NEXT_PUBLIC_API_URL is not configured');

  const token = await getAccessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const activeClientId = getActiveClientId();
  if (activeClientId) headers['X-Client-Id'] = activeClientId;
  const res = await fetch(`${base}${path}`, { headers });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
