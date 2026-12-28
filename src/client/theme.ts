import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

export type ThemeMode = 'light' | 'dark';

export const THEME_PREFERENCE_KEY = 'zevo-pay-theme';

export function readThemePreference(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    return window.localStorage.getItem(THEME_PREFERENCE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyDocumentTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#081321');
}

export function useThemePreference(): [ThemeMode, Dispatch<SetStateAction<ThemeMode>>] {
  const [theme, setTheme] = useState<ThemeMode>(readThemePreference);

  useEffect(() => {
    applyDocumentTheme(theme);
    try {
      window.localStorage.setItem(THEME_PREFERENCE_KEY, theme);
    } catch {
      // Theme preference is optional; the page remains usable when storage is disabled.
    }
  }, [theme]);

  useEffect(() => {
    const syncStoredTheme = (event: StorageEvent) => {
      if (event.key !== THEME_PREFERENCE_KEY && event.key !== null) return;
      setTheme(event.newValue === 'dark' ? 'dark' : 'light');
    };
    window.addEventListener('storage', syncStoredTheme);
    return () => window.removeEventListener('storage', syncStoredTheme);
  }, []);

  return [theme, setTheme];
}
