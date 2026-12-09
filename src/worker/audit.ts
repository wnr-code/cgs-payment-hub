import { randomId } from './crypto';
import type { AdminAuth, Env } from './types';

type ActorType = 'ADMIN' | 'SYSTEM' | 'PROVIDER';

export async function writeAudit(
  env: Env,
  input: {
    actor?: AdminAuth | null;
    actorType?: ActorType;
    action: string;
    targetType: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
    requestId?: string | null;
  },
): Promise<void> {
  await env['bin-pay'].prepare(
    `INSERT INTO audit_logs
       (id, actor_admin_id, actor_type, action, target_type, target_id, metadata_json, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    randomId('aud'),
    input.actor?.id ?? null,
    input.actor ? 'ADMIN' : (input.actorType ?? 'SYSTEM'),
    input.action,
    input.targetType,
    input.targetId ?? null,
    JSON.stringify(input.metadata ?? {}),
    input.requestId ?? null,
    new Date().toISOString(),
  ).run();
}
