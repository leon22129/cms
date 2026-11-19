import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Circle, Contrast, Monitor, Moon, Square, Sun } from 'lucide-react';
import { themeLabels, themePreferences, type ThemePreference } from '../shared/theme';
import { api } from './api';
import { useAuth, useToast } from './hooks';

const storageKey = 'workspace.appearance';
const icons = {
  system: Monitor,
  light: Sun,
  dark: Moon,
  slate: Contrast,
  black: Circle,
  grey: Square,
};
const pageColors = {
  light: '#f6f7f4',
  dark: '#131b18',
  slate: '#1b2535',
  black: '#000000',
  grey: '#1c1c1c',
};
const ThemeContext = createContext<{
  preference: ThemePreference;
  saving: boolean;
  change: (value: ThemePreference) => Promise<void>;
}>({ preference: 'system', saving: false, change: async () => {} });

function cachedPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(storageKey);
    if (
      value === 'light' ||
      value === 'dark' ||
      value === 'slate' ||
      value === 'black' ||
      value === 'grey'
    )
      return value;
  } catch {
    // The account preference does not depend on local storage.
  }
  return 'system';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, loading, reload } = useAuth();
  const toast = useToast();
  const [initial] = useState(cachedPreference);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const [pending, setPending] = useState<{ userId: string; value: ThemePreference } | null>(null);
  const busy = useRef(false);
  const preference = loading
    ? initial
    : pending?.userId === user?.id && pending
      ? pending.value
      : user?.theme || 'system';
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved === 'light' ? 'light' : 'dark';
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', pageColors[resolved]);
  }, [resolved]);

  useEffect(() => {
    // Cache only saved choices; failed requests must not change the next page load.
    if (loading || pending) return;
    try {
      localStorage.setItem(storageKey, preference);
    } catch {
      // Private browsing and blocked storage still support account preferences.
    }
  }, [loading, pending, preference]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey && user) void reload();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [user, reload]);

  async function change(value: ThemePreference) {
    if (!user || busy.current || value === preference) return;
    busy.current = true;
    setPending({ userId: user.id, value });
    try {
      await api('/auth/preferences', { method: 'PUT', body: JSON.stringify({ theme: value }) });
      await reload();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  return (
    <ThemeContext.Provider value={{ preference, saving: pending !== null, change }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function AppearanceSetting() {
  const { preference, saving, change } = useContext(ThemeContext);
  const id = useId();
  return (
    <div className="appearance-preference">
      <label htmlFor={id}>Appearance</label>
      <select
        id={id}
        value={preference}
        disabled={saving}
        onChange={(event) => void change(event.target.value as ThemePreference)}
      >
        {themePreferences.map((value) => (
          <option key={value} value={value}>
            {themeLabels[value]}
          </option>
        ))}
      </select>
      <p>
        Choose Slate for blue-gray surfaces, Black for black, or Dark Grey for charcoal. System
        default follows your device’s appearance. Changes save automatically.
      </p>
      {saving && <span role="status">Saving appearance…</span>}
    </div>
  );
}

export function ThemeControl() {
  const { preference, saving, change } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const Icon = icons[preference];

  useEffect(() => {
    if (!open) return;
    container.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div
      className="theme-control"
      ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="icon-button theme-trigger"
        aria-label={`Appearance: ${themeLabels[preference]}`}
        title={`Appearance: ${themeLabels[preference]}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon size={19} aria-hidden="true" />
      </button>
      {open && (
        <div className="theme-menu" id={id} role="group" aria-label="Appearance">
          <span>Appearance</span>
          {themePreferences.map((value) => {
            const ChoiceIcon = icons[value];
            return (
              <button
                type="button"
                key={value}
                aria-pressed={preference === value}
                disabled={saving}
                onClick={() => {
                  void change(value);
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                <ChoiceIcon size={16} aria-hidden="true" />
                {themeLabels[value]}
                {preference === value && (
                  <Check size={15} className="theme-check" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
