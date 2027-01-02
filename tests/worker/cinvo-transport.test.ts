import { afterEach, describe, expect, it, vi } from 'vitest';
import { cinvoCallbackTransport } from '../../src/worker/outbox';
import type { Env } from '../../src/worker/types';

describe('isolated CINVO transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('uses the binding only for the exact configured app and URL', async () => {
    const service = vi.fn(async () => new Response('service'));
    const internet = vi.fn(async () => new Response('public'));
    vi.stubGlobal('fetch', internet);
    const env = { CINVO_CALLBACK_APP_ID: 'cinvo', CINVO_CALLBACK_SERVICE: { fetch: service } } as unknown as Env;
    const url = 'https://cinvo.zevo.biz.id/api/zevo-pay/webhook';
    expect(await (await cinvoCallbackTransport(env, 'cinvo', url, {method:'POST'})).text()).toBe('service');
    expect(await (await cinvoCallbackTransport(env, 'other', url, {method:'POST'})).text()).toBe('public');
    expect(await (await cinvoCallbackTransport(env, 'cinvo', url + '?different=1', {method:'POST'})).text()).toBe('public');
    expect(service).toHaveBeenCalledTimes(1);
    expect(internet).toHaveBeenCalledTimes(2);
  });
});
