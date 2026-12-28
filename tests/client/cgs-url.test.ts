import { describe, expect, it } from 'vitest';
import { CGS_CANONICAL_ORIGIN, currentCgsOrigin } from '../../src/client/cgs-url';

describe('CGS public browser origin selection', () => {
  it('keeps the canonical host when the canonical domain is opened', () => {
    expect(currentCgsOrigin('https://pay.cgs.my.id')).toBe('https://pay.cgs.my.id');
  });

  it('uses the alias host for copied dashboard endpoints and integration examples', () => {
    expect(currentCgsOrigin('https://pay.zevo.biz.id')).toBe('https://pay.zevo.biz.id');
  });

  it('does not generate public integration URLs from unrecognized preview or arbitrary origins', () => {
    expect(currentCgsOrigin('https://preview.example')).toBe(CGS_CANONICAL_ORIGIN);
  });
});
