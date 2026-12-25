import { useEffect, useState } from 'react';
import { getAuthSnapshot, subscribeAuth, type AuthSnapshot } from '../lib/google/auth';

export function useAuth(): AuthSnapshot {
  const [snapshot, setSnapshot] = useState<AuthSnapshot>(getAuthSnapshot);
  useEffect(() => subscribeAuth(() => setSnapshot(getAuthSnapshot())), []);
  return snapshot;
}
