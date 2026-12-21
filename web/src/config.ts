const rawApi = (import.meta.env.VITE_API_URL as string | undefined)?.trim() ?? '';
const rawWs = (import.meta.env.VITE_WS_URL as string | undefined)?.trim() ?? '';

export const API_BASE = rawApi ? rawApi.replace(/\/+$/, '') : '';

export function apiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  return `${API_BASE}${path}`;
}

export function resolveArtworkUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('/api/')) return apiUrl(url);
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
