import { describe, expect, it } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

const context = { waitUntil: () => undefined } as unknown as ExecutionContext;
const packageName = 'id.cgs.paymenthub';
const fingerprint = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';

describe('TWA asset links endpoint', () => {
  it('serves a valid empty JSON statement list until Android signing data is supplied', async () => {
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/.well-known/assetlinks.json'),
      {} as Env,
      context,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual([]);
  });

  it('builds the Digital Asset Links statement from the supplied package and fingerprints', async () => {
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/.well-known/assetlinks.json'),
      {
        TWA_ANDROID_PACKAGE_NAME: packageName,
        TWA_ANDROID_SHA256_CERT_FINGERPRINTS: `${fingerprint}, ${fingerprint}`,
      } as Env,
      context,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: [fingerprint],
      },
    }]);
  });

  it('fails closed when only part of the TWA configuration is supplied', async () => {
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/.well-known/assetlinks.json'),
      { TWA_ANDROID_PACKAGE_NAME: packageName } as Env,
      context,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'assetlinks_not_configured' } });
  });
});
