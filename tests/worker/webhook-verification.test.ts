import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import { verifyApplicationWebhook } from '../../src/worker/webhook-verification';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-webhook-test-key-long-enough-for-cgs-pay';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(21)));
const webhookSecret = 'synthetic-quranku-webhook-secret-for-testing';
const webhookUrl = 'https://quran.cgs.my.id/api/payment-webhook';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function verificationEnv(options: { pendingSecret?: string } = {}) {
  const webhookSecretCiphertext = await encryptSecret(webhookSecret, encryptionKey);
  const pendingSecretCiphertext = options.pendingSecret
    ? await encryptSecret(options.pendingSecret, encryptionKey)
    : null;
  const writes: Array<{ sql: string; bindings: unknown[] }> = [];
  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          bindings = values;
          return statement;
        },
        async first<T>() {
          if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
            return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
          }
          if (sql.includes('SELECT a.id, a.name, a.webhook_url, a.webhook_secret_ciphertext')) {
            return {
              id: 'app_quranku',
              name: 'QuranKu',
              webhook_url: webhookUrl,
              webhook_secret_ciphertext: webhookSecretCiphertext,
              webhook_secret_pending_ciphertext: pendingSecretCiphertext,
              webhook_secret_pending_created_at: options.pendingSecret ? '2026-12-09T00:00:00.000Z' : null,
              webhook_verification_status: 'UNVERIFIED',
              webhook_last_tested_at: null,
              webhook_verified_at: null,
              webhook_last_test_http_status: null,
              webhook_last_test_latency_ms: null,
              webhook_last_test_error: null,
            } as T;
          }
          return null;
        },
        async run() {
          writes.push({ sql, bindings });
          return { success: true, meta: { changes: 1 } };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  const env = {
    'bin-pay': database,
    ADMIN_API_KEY: adminKey,
    CREDENTIALS_ENCRYPTION_KEY: encryptionKey,
  } as unknown as Env;
  return { env, writes };
}

function adminRequest(candidate = false): Request {
  return new Request(`https://pay.cgs.my.id/api/v1/admin/applications/app_quranku/webhook-verification${candidate ? '?candidate=rotation' : ''}`, {
    method: 'POST',
    headers: { 'x-admin-key': adminKey },
  });
}

describe('CGS Pay outgoing webhook endpoint verification', () => {
  it('sends a signed non-payment challenge and requires the receiver to echo it', async () => {
    const { env, writes } = await verificationEnv();
    let capturedRequest: { url: string; init: RequestInit } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequest = { url: String(input), init: init ?? {} };
      const challenge = JSON.parse(String(init?.body)) as {
        id: string;
        event: string;
        data: { challenge: string };
      };
      return new Response(JSON.stringify({
        event: challenge.event,
        challenge: challenge.data.challenge,
        message: 'QuranKu challenge diterima.',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const response = await verifyApplicationWebhook(adminRequest(), env, 'app_quranku', 'req_verify_quranku');
    const result = await response.json() as {
      verification: { status: string; http_status: number; error: string | null };
      receiver_message: string | null;
    };
    const sent = capturedRequest as { url: string; init: RequestInit } | null;
    expect(sent).not.toBeNull();
    expect(sent?.url).toBe(webhookUrl);
    expect(sent?.init.method).toBe('POST');
    expect(sent?.init.redirect).toBe('manual');
    const headers = new Headers(sent?.init.headers);
    const bodyText = String(sent?.init.body);
    const event = JSON.parse(bodyText) as { id: string; event: string; data: { challenge: string } };
    expect(event.event).toBe('webhook.test');
    expect(event.id).toBe(headers.get('x-cgs-event-id'));
    expect(event.data.challenge).toMatch(/^challenge_/);
    expect(bodyText).not.toContain('payment.paid');
    expect(headers.get('x-cgs-signature')).toBe(`sha256=${await hmacHex(webhookSecret, `${headers.get('x-cgs-timestamp')}.${bodyText}`)}`);
    expect(result).toMatchObject({
      verification: { status: 'VERIFIED', http_status: 200, error: null },
      receiver_message: 'QuranKu challenge diterima.',
    });
    expect(writes.find(({ sql }) => sql.includes('UPDATE applications'))?.bindings[0]).toBe('VERIFIED');
    expect(writes.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') && bindings.includes('application.webhook.verified'))).toBe(true);
  });

  it('shows receiver rejection details as a failed test, not a verified endpoint', async () => {
    const { env, writes } = await verificationEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'unsupported_event' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })));

    const response = await verifyApplicationWebhook(adminRequest(), env, 'app_quranku', 'req_verify_quranku_failed');
    const result = await response.json() as { verification: { status: string; http_status: number; error: string } };

    expect(result.verification.status).toBe('FAILED');
    expect(result.verification.http_status).toBe(400);
    expect(result.verification.error).toContain('unsupported_event');
    expect(writes.find(({ sql }) => sql.includes('UPDATE applications'))?.bindings[0]).toBe('FAILED');
    expect(writes.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') && bindings.includes('application.webhook.verification_failed'))).toBe(true);
  });

  it('does not verify an endpoint that returns 2xx without echoing the challenge', async () => {
    const { env, writes } = await verificationEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));

    const response = await verifyApplicationWebhook(adminRequest(), env, 'app_quranku', 'req_verify_quranku_no_echo');
    const result = await response.json() as { verification: { status: string; http_status: number; error: string } };

    expect(result.verification.status).toBe('FAILED');
    expect(result.verification.http_status).toBe(204);
    expect(result.verification.error).toContain('JSON challenge yang valid');
    expect(writes.find(({ sql }) => sql.includes('UPDATE applications'))?.bindings[0]).toBe('FAILED');
  });

  it('reports redirects and never follows them to another URL', async () => {
    const { env } = await verificationEnv();
    const fetchMock = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'https://elsewhere.example.test/webhook' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await verifyApplicationWebhook(adminRequest(), env, 'app_quranku', 'req_verify_quranku_redirect');
    const result = await response.json() as { verification: { status: string; error: string } };

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.verification.status).toBe('FAILED');
    expect(result.verification.error).toContain('mengalihkan request');
  });

  it('tests a staged whSecret candidate without replacing the active secret and persists candidate verification separately', async () => {
    const candidateSecret = 'new-candidate-webhook-secret-for-rotation-test';
    const { env, writes } = await verificationEnv({ pendingSecret: candidateSecret });
    let capturedRequest: { init: RequestInit } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequest = { init: init ?? {} };
      const challenge = JSON.parse(String(init?.body)) as { event: string; data: { challenge: string } };
      return new Response(JSON.stringify({
        event: challenge.event,
        challenge: challenge.data.challenge,
        message: `receiver saw ${candidateSecret}`,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }));

    const response = await verifyApplicationWebhook(adminRequest(true), env, 'app_quranku', 'req_verify_candidate');
    const result = await response.json() as {
      credential_type: string;
      receiver_message: string | null;
      verification: { status: string; tested_at: string; verified_at: string | null };
    };
    const sent = capturedRequest as { init: RequestInit } | null;
    const headers = new Headers(sent?.init.headers);
    const bodyText = String(sent?.init.body);

    expect(response.status).toBe(200);
    expect(result.credential_type).toBe('staged_webhook_secret');
    expect(result.receiver_message).toBe('receiver saw [redacted]');
    expect(JSON.stringify(result)).not.toContain(candidateSecret);
    expect(result.verification).toMatchObject({ status: 'VERIFIED', verified_at: result.verification.tested_at });
    expect(headers.get('x-cgs-signature')).toBe(`sha256=${await hmacHex(candidateSecret, `${headers.get('x-cgs-timestamp')}.${bodyText}`)}`);
    expect(headers.get('x-cgs-signature')).not.toBe(`sha256=${await hmacHex(webhookSecret, `${headers.get('x-cgs-timestamp')}.${bodyText}`)}`);
    const persisted = writes.find(({ sql }) => sql.includes('UPDATE applications'));
    expect(persisted?.sql).toContain('webhook_secret_pending_verified_at');
    expect(persisted?.bindings[1]).toBe(result.verification.verified_at);
    expect(writes.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') && bindings.includes('application.webhook_secret.rotation_verified'))).toBe(true);
  });
});
