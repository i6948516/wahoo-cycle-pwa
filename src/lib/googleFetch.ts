import { getAccessToken, refreshAccessToken } from './google/auth';

export class GoogleApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }
}

async function toGoogleError(res: Response): Promise<GoogleApiError> {
  let message = res.statusText || `HTTP ${res.status}`;
  try {
    const data = await res.json();
    message = data?.error?.message || message;
  } catch {
    // Тело может быть не JSON.
  }
  return new GoogleApiError(res.status, message);
}

export async function googleFetch(
  url: string,
  init: RequestInit = {},
  allowRetry = true,
): Promise<Response> {
  const accessToken = await getAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);

  let res = await fetch(url, { ...init, headers, cache: 'no-store' });

  if (res.status === 401 && allowRetry) {
    const refreshed = await refreshAccessToken();
    headers.set('Authorization', `Bearer ${refreshed}`);
    res = await fetch(url, { ...init, headers, cache: 'no-store' });
  }

  if (!res.ok) throw await toGoogleError(res);
  return res;
}
