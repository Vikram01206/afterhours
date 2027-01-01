const DEFAULT_RAILWAY_BACKEND = 'https://afterhours-server-production-e726d99e.up.railway.app';
const isVercelHost = typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');

const rawApi =
  (import.meta.env.VITE_API_URL as string | undefined)?.trim() || (isVercelHost ? DEFAULT_RAILWAY_BACKEND : '');
const rawWs =
  (import.meta.env.VITE_WS_URL as string | undefined)?.trim() ||
  (isVercelHost ? DEFAULT_RAILWAY_BACKEND.replace(/^https:/, 'wss:') : '');

export const API_BASE = rawApi ? rawApi.replace(/\/+$/, '') : '';

export function apiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  return `${API_BASE}${path}`;
}

/** `px` asks for a bigger copy from hosts that put the size in the address. */
export function resolveArtworkUrl(url: string | null | undefined, px = 226): string | null {
  if (!url) return null;
  if (url.startsWith('/api/')) return apiUrl(url);
  if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+/, `=w${px}-h${px}`);
  return url;
}

export function wsUrl(path: string): string {
  if (rawWs) {
    return `${rawWs.replace(/\/+$/, '')}${path}`;
  }
  if (rawApi) {
    const converted = rawApi.replace(/^http/i, 'ws').replace(/\/+$/, '');
    return `${converted}${path}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}
