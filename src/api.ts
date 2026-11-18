import { DataCache } from './data-cache';

export const dataCache = new DataCache();
let csrfToken = '';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, ...options.headers },
  });
  const data = await response.json().catch((error: unknown) => {
    // A cancelled body read must not become a successful object response for a list request.
    if (options.signal?.aborted) throw error;
    return { error: 'The server is unavailable. Check that the API is running.' };
  });
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      dataCache.clear();
      window.dispatchEvent(new Event('workspace:unauthorized'));
    }
    throw new ApiError(
      data.error || 'Something went wrong. Please try again.',
      response.status,
      data,
    );
  }
  if (path === '/auth/session' || (options.method && options.method !== 'GET')) dataCache.clear();
  if (data.csrfToken) csrfToken = data.csrfToken;
  return data as T;
}
export const refreshData = () => {
  dataCache.clear();
  window.dispatchEvent(new Event('workspace:refresh'));
};
export function queryString(values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  return params.size ? `?${params}` : '';
}
