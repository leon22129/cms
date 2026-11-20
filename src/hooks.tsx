import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { User } from '../shared/types';
import { api, dataCache } from './api';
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
  const reload = useCallback(async (background = false) => {
    try {
      setSession(await api<Session>('/auth/session'));
      setError('');
    } catch (e) {
      if (!background) setError((e as Error).message);
    } finally {
      if (!background) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    const logout = () => {
      setSession((s) => (s ? { ...s, user: null } : null));
      void reload();
    };
    window.addEventListener('workspace:unauthorized', logout);
    const refreshSession = () => {
      void reload(true);
    };
    window.addEventListener('focus', refreshSession);
    return () => {
      window.removeEventListener('workspace:unauthorized', logout);
      window.removeEventListener('focus', refreshSession);
    };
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
  const cacheable =
    path === '/options' || path === '/interviews' || path.startsWith('/interviews?');
  const initial = (): { path: string; data: T | null; loading: boolean; error: string } => {
    const cached = cacheable ? dataCache.peek<T>(path) : undefined;
    return { path, data: cached?.data ?? null, loading: !cached, error: '' };
  };
  const [state, setState] = useState(initial);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setVersion((x) => x + 1);
    window.addEventListener('workspace:refresh', refresh);
    return () => window.removeEventListener('workspace:refresh', refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const cached = cacheable ? dataCache.peek<T>(path) : undefined;
    if (cached) {
      setState({ path, data: cached.data, loading: false, error: '' });
      return;
    }
    // Keep mounted details and their feedback during a refresh of the same data.
    // A different filter/path still starts without records from the previous scope.
    setState((previous) => ({
      path,
      data: previous.path === path ? previous.data : null,
      loading: true,
      error: '',
    }));
    const request = cacheable
      ? dataCache.load<T>(path, (signal) => api<T>(path, { signal }))
      : api<T>(path, { signal: controller.signal });
    request
      .then((data) => {
        if (!controller.signal.aborted) setState({ path, data, loading: false, error: '' });
      })
      .catch((e: Error) => {
        if (controller.signal.aborted) return;
        // A save or session reload can invalidate a request while this view stays mounted.
        if (e.name === 'AbortError') setVersion((value) => value + 1);
        else setState({ path, data: null, loading: false, error: e.message });
      });
    // A shared request may still be needed by another page/form after this one unmounts.
    return () => controller.abort();
  }, [path, version, cacheable]);
  const current = state.path === path ? state : initial();
  return { ...current, retry: () => setVersion((x) => x + 1) };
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
