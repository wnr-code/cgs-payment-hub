import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDocumentTheme, readThemePreference } from '../../src/client/theme';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared appearance preference', () => {
  it('defaults to light and uses a stored dark choice', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => null } });
    expect(readThemePreference()).toBe('light');

    vi.stubGlobal('window', { localStorage: { getItem: () => 'dark' } });
    expect(readThemePreference()).toBe('dark');
  });

  it('falls back safely when browser storage is unavailable', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => { throw new Error('storage blocked'); } } });
    expect(readThemePreference()).toBe('light');
  });

  it('synchronizes the page theme and browser chrome color', () => {
    const meta = { setAttribute: vi.fn() };
    const root = { dataset: {} as DOMStringMap, style: { colorScheme: '' } };
    const documentMock = {
      documentElement: root,
      querySelector: vi.fn(() => meta),
    };
    vi.stubGlobal('document', documentMock as unknown as Document);

    applyDocumentTheme('dark');

    expect(root.dataset.theme).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(meta.setAttribute).toHaveBeenCalledWith('content', '#081321');
  });
});
