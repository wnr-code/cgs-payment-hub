import { jsonResponse } from './http';
import type { Env } from './types';

interface PublicApplicationRow {
  name: string;
}

export async function listPublicApplications(env: Env): Promise<Response> {
  const rows = await env['bin-pay'].prepare(
    `SELECT a.name
     FROM applications a
     WHERE a.status = 'ACTIVE'
       AND a.environment = 'live'
       AND a.webhook_url IS NOT NULL
       AND length(trim(a.webhook_url)) > 0
     ORDER BY a.name COLLATE NOCASE ASC
     LIMIT 100`,
  ).all<PublicApplicationRow>();

  return jsonResponse({
    applications: (rows.results ?? []).map(({ name }) => ({ name })),
  });
}
