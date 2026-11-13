import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { User } from '../shared/types';
import { api } from './api';
import { resolveTimeZone } from '../shared/time';

type Session = { user: User | null; csrfToken: string };
const AuthContext = createContext<{
  user: User | null;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
}>({ user: null, loading: true, error: '', reload: async () => {} });
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try {
      setSession(await api<Session>('/auth/session'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    const logout = () => {
      setSession((s) => (s ? { ...s, user: null } : null));
      void reload();
    };
    window.addEventListener('workspace:unauthorized', logout);
    return () => window.removeEventListener('workspace:unauthorized', logout);
  }, [reload]);
  return (
    <AuthContext.Provider
      value={{
        user: session?.user || null,
        loading,
        error,
        reload,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export const useAuth = () => useContext(AuthContext);
export const useTimeZone = () => resolveTimeZone(useAuth().user?.timeZone);
export function useCurrentTime() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      const current = Date.now();
      setNow(current);
      clearTimeout(timer);
      timer = setTimeout(update, 60_000 - (current % 60_000));
    };
    const resume = () => {
      if (document.visibilityState === 'visible') update();
    };
    update();
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  return now;
}
export function useData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setVersion((x) => x + 1);
    window.addEventListener('workspace:refresh', refresh);
    return () => window.removeEventListener('workspace:refresh', refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api<T>(path, { signal: controller.signal })
      .then(setData)
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, version]);
  return { data, loading, error, retry: () => setVersion((x) => x + 1) };
}
const ToastContext = createContext<(message: string, kind?: 'success' | 'error') => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; kind: string; id: number } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const show = useCallback(
    (message: string, kind = 'success') => setToast({ message, kind, id: Date.now() }),
    [],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          <span>{toast.kind === 'success' ? '✓' : '!'}</span>
          {toast.message}
          <button aria-label="Dismiss notification" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);
