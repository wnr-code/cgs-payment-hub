export const CGS_CANONICAL_ORIGIN = 'https://pay.cgs.my.id';
export const CGS_PUBLIC_ORIGINS = [CGS_CANONICAL_ORIGIN, 'https://pay.zevo.biz.id'] as const;

/** Select the active public domain only when the current page uses a known CGS origin. */
export function currentCgsOrigin(origin?: string): string {
  const candidate = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return (CGS_PUBLIC_ORIGINS as readonly string[]).includes(candidate)
    ? candidate
    : CGS_CANONICAL_ORIGIN;
}
