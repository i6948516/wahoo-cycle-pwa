import { useState } from 'react';
import { signIn } from '../lib/google/auth';
import { isGoogleConfigured } from '../lib/google/config';
import { errorMessage } from '../lib/errors';
import { useAuth } from '../hooks/useAuth';
import { Icon } from './Icons';

export function AuthButton() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = isGoogleConfigured();

  async function handleSignIn() {
    setBusy(true);
    setError(null);
    try {
      await signIn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (auth.status === 'authorized') {
    return (
      <div className="auth-chip" title="Доступ к Google Drive и Google Sheets получен">
        <span className="status-dot" />
        <span>Google подключён</span>
        <Icon name="check" size={15} />
      </div>
    );
  }

  return (
    <div className="auth-box">
      <button
        type="button"
        className="btn btn-light btn-sm"
        onClick={() => void handleSignIn()}
        disabled={busy || auth.status === 'authorizing' || !configured}
        title={!configured ? 'Заполните VITE_GOOGLE_CLIENT_ID в .env.local' : undefined}
      >
        {busy || auth.status === 'authorizing' ? (
          <span className="spinner spinner-dark" aria-hidden="true" />
        ) : (
          <Icon name="lock" size={15} />
        )}
        {auth.status === 'authorizing' ? 'Подключаю…' : 'Подключить Google'}
      </button>
      {error && (
        <div className="auth-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
