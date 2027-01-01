export type ApiRequestError = Error & {
  status?: number;
  requestId?: string;
  requestPath?: string;
};

type ApiResponse = {
  error?: { message?: string; code?: string };
  request_id?: string;
};

export async function apiRequest<T>(path: string, adminKey = '', init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (adminKey) headers.set('x-admin-key', adminKey);
  headers.set('x-cgs-admin-session', '1');
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');

  const response = await fetch(path, { ...init, headers, cache: 'no-store', credentials: 'same-origin' });
  const data = await response.json().catch(() => ({})) as ApiResponse & T;
  if (!response.ok) {
    const message = data.error?.message || `Request gagal (${response.status})`;
    const requestId = typeof data.request_id === 'string' ? data.request_id : undefined;
    const requestPath = path.split('?')[0] || path;
    const diagnostic = response.status >= 500
      ? ` (HTTP ${response.status}${requestId ? ` · ID ${requestId}` : ''} · ${requestPath})`
      : '';
    const error = new Error(`${message}${diagnostic}`) as ApiRequestError;
    error.status = response.status;
    error.requestId = requestId;
    error.requestPath = requestPath;
    throw error;
  }
  return data;
}
