import { GOOGLE_CLIENT_ID } from './config';
import { loadGis } from './scripts';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
];

export type AuthStatus = 'signed_out' | 'authorizing' | 'authorized';

export interface AuthSnapshot {
  status: AuthStatus;
  expiresAt: number | null;
}

export class AuthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

type TokenInfo = { value: string; expiresAt: number };

let gisClient: any | null = null;
let token: TokenInfo | null = null;
let authStatus: AuthStatus = 'signed_out';
let pending: Promise<string> | null = null;
const listeners = new Set<() => void>();

let snapshot: AuthSnapshot = { status: 'signed_out', expiresAt: null };

function emit(): void {
  const next: AuthSnapshot = { status: authStatus, expiresAt: token?.expiresAt ?? null };
  if (next.status === snapshot.status && next.expiresAt === snapshot.expiresAt) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAuthSnapshot(): AuthSnapshot {
  return snapshot;
}

export function isTokenValid(marginMs = 30_000): boolean {
  return Boolean(token && token.expiresAt > Date.now() + marginMs);
}

function authErrorText(code: string | undefined, description?: string): string {
  if (code === 'popup_closed') return 'Окно входа Google закрыто.';
  if (code === 'access_denied') return 'Доступ Google не предоставлен.';
  if (code === 'interaction_required') return 'Требуется повторный вход в Google.';
  return description || 'Не удалось получить доступ Google.';
}

async function getClient(): Promise<any> {
  if (!GOOGLE_CLIENT_ID) {
    throw new AuthRequiredError(
      'Не настроен VITE_GOOGLE_CLIENT_ID. Заполните .env.local и перезапустите dev-сервер.',
    );
  }

  await loadGis();
  if (!window.google?.accounts?.oauth2) {
    throw new AuthRequiredError('Google Identity Services недоступен.');
  }

  if (!gisClient) {
    gisClient = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPES.join(' '),
      callback: () => {},
    });
  }
  return gisClient;
}

function requestToken(prompt?: string): Promise<string> {
  if (pending) return pending;

  authStatus = 'authorizing';
  emit();

  const request = (async (): Promise<string> => {
    const client = await getClient();
    return new Promise<string>((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        fn();
      };

      client.callback = (r: {
        access_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      }) => {
        if (r.error || !r.access_token) {
          finish(() => reject(new AuthRequiredError(authErrorText(r.error, r.error_description))));
          return;
        }
        const value = r.access_token;
        token = {
          value,
          expiresAt: Date.now() + Number(r.expires_in ?? 3600) * 1000,
        };
        authStatus = 'authorized';
        emit();
        finish(() => resolve(value));
      };

      client.error_callback = (e: { type?: string; message?: string }) => {
        finish(() => reject(new AuthRequiredError(authErrorText(e?.type, e?.message))));
      };

      try {
        client.requestAccessToken(prompt === undefined ? undefined : { prompt });
      } catch (e) {
        finish(() => reject(e instanceof Error ? e : new AuthRequiredError('Ошибка запуска входа.')));
      }
    });
  })();

  pending = request;
  void request
    .catch(() => {
      token = null;
      authStatus = 'signed_out';
      emit();
    })
    .finally(() => {
      if (pending === request) pending = null;
      if (authStatus === 'authorizing') {
        authStatus = token ? 'authorized' : 'signed_out';
        emit();
      }
    });

  return request;
}

function clearToken(message: string): never {
  token = null;
  authStatus = 'signed_out';
  emit();
  throw new AuthRequiredError(message);
}

export async function signIn(): Promise<string> {
  if (isTokenValid()) return token!.value;
  return requestToken();
}

/** Access token для Google API. Токен не сохраняется в localStorage. */
export async function getAccessToken(): Promise<string> {
  if (isTokenValid()) return token!.value;

  // Токен был получен в этой вкладке, но истёк — пробуем тихое обновление.
  if (token) {
    try {
      return await requestToken('');
    } catch {
      clearToken('Сессия Google истекла — подключите аккаунт снова.');
    }
  }

  throw new AuthRequiredError('Google не подключён. Нажмите «Подключить Google».');
}

export async function refreshAccessToken(): Promise<string> {
  if (!token) {
    throw new AuthRequiredError('Google не подключён. Нажмите «Подключить Google».');
  }
  try {
    return await requestToken('');
  } catch {
    clearToken('Сессия Google истекла — подключите аккаунт снова.');
  }
}

export function signOut(): void {
  if (token) {
    try {
      window.google?.accounts?.oauth2?.revoke(token.value, () => {});
    } catch {
      // revoke — best effort
    }
  }
  token = null;
  authStatus = 'signed_out';
  emit();
}
