import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from './theme';

export default function ThemeToggle({
  theme,
  onToggle,
  className = '',
}: {
  theme: ThemeMode;
  onToggle: () => void;
  className?: string;
}) {
  return <button
    className={`theme-toggle ${className}`.trim()}
    type="button"
    onClick={onToggle}
    aria-label="Mode gelap"
    aria-pressed={theme === 'dark'}
    title={`Mode ${theme === 'dark' ? 'gelap' : 'terang'} · klik untuk mengubah`}
  >
    {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
  </button>;
}
