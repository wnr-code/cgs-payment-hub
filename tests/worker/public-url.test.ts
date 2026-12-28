import { describe, expect, it } from 'vitest';
import { publicBaseUrlFor } from '../../src/worker/public-url';
import type { Env } from '../../src/worker/types';

const productionEnv = {
  ENVIRONMENT: 'production',
  PUBLIC_BASE_URL: 'https://pay.cgs.my.id',
  PUBLIC_BASE_URLS: 'https://pay.zevo.biz.id',
} as unknown as Env;

function requestAt(origin: string): Request {
  return new Request(`${origin}/api/v1/payments/create`);
}

describe('configured public base URLs', () => {
  it('preserves the canonical host when a request uses the existing domain', () => {
    expect(publicBaseUrlFor(requestAt('https://pay.cgs.my.id'), productionEnv)).toBe('https://pay.cgs.my.id');
  });

  it('uses the matching configured alias for checkout links and confirmation URLs', () => {
    expect(publicBaseUrlFor(requestAt('https://pay.zevo.biz.id'), productionEnv)).toBe('https://pay.zevo.biz.id');
  });

  it('does not trust an unconfigured request host when selecting absolute URLs', () => {
    expect(publicBaseUrlFor(requestAt('https://attacker.example'), productionEnv)).toBe('https://pay.cgs.my.id');
  });

  it('keeps development requests on their local origin', () => {
    expect(publicBaseUrlFor(requestAt('http://localhost:8787'), {
      ENVIRONMENT: 'development',
      PUBLIC_BASE_URL: 'https://pay.cgs.my.id',
      PUBLIC_BASE_URLS: 'https://pay.zevo.biz.id',
    } as unknown as Env)).toBe('http://localhost:8787');
  });

  it('rejects invalid or insecure production aliases', () => {
    expect(() => publicBaseUrlFor(requestAt('https://pay.cgs.my.id'), {
      ...productionEnv,
      PUBLIC_BASE_URLS: 'http://pay.zevo.biz.id',
    } as unknown as Env)).toThrowError('PUBLIC_BASE_URL dan PUBLIC_BASE_URLS harus berisi origin HTTPS yang valid.');
  });
});
