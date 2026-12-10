import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Clock3,
  Copy,
  FileClock,
  GitFork,
  KeyRound,
  LayoutDashboard,
  Link2,
  LockKeyhole,
  Menu,
  RefreshCw,
  RotateCw,
  Save,
  Server,
  Settings,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';

type ModuleId = 'overview' | 'connector' | 'webhooks' | 'audit' | 'docs' | 'settings';
type DeliveryStatus = 'PENDING' | 'IN_FLIGHT' | 'DELIVERED' | 'DEAD';

interface Summary {
  payments_total: number;
  payments_paid: number;
  payments_pending: number;
  paid_amount_idr: number;
  deliveries_total: number;
  deliveries_pending: number;
  deliveries_dead: number;
}

interface OverviewData {
  environment: string;
  public_base_url: string | null;
  summary: Summary;
  trakteer: { configured: boolean; checkout_ready?: boolean; creator_user_id?: string | null; display_name?: string; updated_at?: string };
  recent_deliveries: Delivery[];
  payment_transition_policy: string;
}

interface Delivery {
  id: string;
  app_id: string;
  app_name: string;
  payment_id: string;
  target_url: string;
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string;
  last_http_status: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
}

interface AuditLog {
  id: string;
  actor_type: string;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata_json: string;
  request_id: string | null;
  created_at: string;
}

interface ConnectorData {
  connector: {
    configured: boolean;
    checkout_ready?: boolean;
    creator_user_id?: string | null;
    display_name?: string;
    is_active?: number;
    hmac_secret_configured?: boolean;
    native_webhook_token_configured?: boolean;
    native_token_source?: 'worker_secret' | 'encrypted_connector' | 'unconfigured';
    updated_at?: string;
    endpoint?: string;
  };
}

interface SettingsData {
  environment: string;
  public_base_url: string | null;
  d1_binding: string;
  d1_ready: boolean;
  encryption_key_configured: boolean;
  checkout_token_secret_configured: boolean;
  admin_key_configured: boolean;
  trakteer_configured: boolean;
  trakteer_checkout_ready: boolean;
  trakteer_webhook_token_configured: boolean;
  trakteer_webhook_token_source: string;
  webhook_policy: string;
  updated_at: string | null;
}

const MODULES = [
  { id: 'overview' as const, label: 'Overview', description: 'Kondisi hub dan transaksi', icon: LayoutDashboard },
  { id: 'connector' as const, label: 'Trakteer Connector', description: 'Ingress dan verifikasi provider', icon: Link2 },
  { id: 'webhooks' as const, label: 'Webhook Monitor', description: 'Delivery, retry, dan replay', icon: Webhook },
  { id: 'audit' as const, label: 'Audit Logs', description: 'Jejak perubahan dan event', icon: FileClock },
  { id: 'docs' as const, label: 'API Docs', description: 'Endpoint dan kontrak signature', icon: BookOpen },
  { id: 'settings' as const, label: 'Settings', description: 'Konfigurasi runtime', icon: Settings },
];

async function apiRequest<T>(path: string, adminKey: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('x-admin-key', adminKey);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({})) as { error?: { message?: string; code?: string } } & T;
  if (!response.ok) {
    const message = data.error?.message || `Request gagal (${response.status})`;
    throw new Error(message);
  }
  return data;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value || 0);
}

function formatDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function statusClass(status: string): string {
  switch (status.toUpperCase()) {
    case 'DELIVERED':
    case 'PAID':
    case 'ACTIVE':
      return 'badge badge--green';
    case 'PENDING':
    case 'IN_FLIGHT':
      return 'badge badge--amber';
    case 'DEAD':
    case 'FAILED':
    case 'SUSPENDED':
    case 'EXPIRED':
      return 'badge badge--red';
    default:
      return 'badge badge--muted';
  }
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state"><CircleDashed size={20} /><strong>{title}</strong><span>{detail}</span></div>;
}

function App() {
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [adminKey, setAdminKey] = useState('');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [connector, setConnector] = useState<ConnectorData['connector'] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [deliveryFilter, setDeliveryFilter] = useState('');
  const [connectorName, setConnectorName] = useState('Trakteer Primary');
  const [creatorUserId, setCreatorUserId] = useState('');
  const [providerSecret, setProviderSecret] = useState('');
  const [providerNativeToken, setProviderNativeToken] = useState('');
  const [savingConnector, setSavingConnector] = useState(false);
  const [replayingId, setReplayingId] = useState('');
  const [copied, setCopied] = useState('');

  const selectedModule = useMemo(() => MODULES.find((item) => item.id === activeModule) ?? MODULES[0], [activeModule]);

  const loadModule = useCallback(async () => {
    if (!connected || !adminKey) return;
    setLoading(true);
    setError('');
    try {
      if (activeModule === 'overview') {
        const [summary, deliveriesResult] = await Promise.all([
          apiRequest<OverviewData>('/api/v1/admin/overview', adminKey),
          apiRequest<{ deliveries: Delivery[] }>('/api/v1/admin/webhook-deliveries?limit=6', adminKey),
        ]);
        setOverview(summary);
        setDeliveries(deliveriesResult.deliveries);
      } else if (activeModule === 'connector') {
        const result = await apiRequest<ConnectorData>('/api/v1/admin/providers/trakteer', adminKey);
        setConnector(result.connector);
        if (result.connector.display_name) setConnectorName(result.connector.display_name);
        setCreatorUserId(result.connector.creator_user_id ?? '');
      } else if (activeModule === 'webhooks') {
        const suffix = deliveryFilter ? `&status=${encodeURIComponent(deliveryFilter)}` : '';
        const result = await apiRequest<{ deliveries: Delivery[] }>(`/api/v1/admin/webhook-deliveries?limit=100${suffix}`, adminKey);
        setDeliveries(result.deliveries);
      } else if (activeModule === 'audit') {
        const result = await apiRequest<{ audit_logs: AuditLog[] }>('/api/v1/admin/audit-logs?limit=100', adminKey);
        setAuditLogs(result.audit_logs);
      } else if (activeModule === 'settings') {
        const result = await apiRequest<SettingsData>('/api/v1/admin/settings', adminKey);
        setSettings(result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tidak dapat memuat data.');
      if (activeModule === 'overview') setConnected(false);
    } finally {
      setLoading(false);
    }
  }, [activeModule, adminKey, connected, deliveryFilter]);

  useEffect(() => {
    void loadModule();
  }, [loadModule]);

  const connect = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!adminKey.trim()) return;
    setConnecting(true);
    setError('');
    try {
      const result = await apiRequest<OverviewData>('/api/v1/admin/overview', adminKey.trim());
      setAdminKey(adminKey.trim());
      setOverview(result);
      setConnected(true);
      setNotice('Terhubung ke CGS Payment Hub. Kunci admin hanya disimpan selama tab ini terbuka.');
      window.setTimeout(() => setNotice(''), 3600);
    } catch (err) {
      setConnected(false);
      setError(err instanceof Error ? err.message : 'Autentikasi admin gagal.');
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = () => {
    setConnected(false);
    setAdminKey('');
    setOverview(null);
    setConnector(null);
    setDeliveries([]);
    setAuditLogs([]);
    setSettings(null);
    setNotice('Kunci admin dibuang dari memori tab ini.');
    window.setTimeout(() => setNotice(''), 2800);
  };

  const openModule = (id: ModuleId) => {
    setActiveModule(id);
    setDrawerOpen(false);
    setError('');
  };

  const saveConnector = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!creatorUserId.trim()) {
      setError('Masukkan Trakteer Creator user ID (bukan slug halaman).');
      return;
    }
    if (!connector?.configured && !providerSecret.trim()) {
      setError('Masukkan secret HMAC trusted settlement adapter saat pertama kali mengonfigurasi connector.');
      return;
    }
    if (providerSecret.trim() && providerSecret.trim().length < 31) {
      setError('Secret HMAC trusted settlement adapter harus memiliki minimal 31 karakter.');
      return;
    }
    setSavingConnector(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest<{
        configured: boolean;
        checkout_ready: boolean;
        creator_user_id: string | null;
        display_name: string;
        hmac_secret_configured: boolean;
        native_webhook_token_configured: boolean;
        native_token_source: 'worker_secret' | 'encrypted_connector';
      }>('/api/v1/admin/providers/trakteer', adminKey, {
        method: 'PUT',
        body: JSON.stringify({
          display_name: connectorName.trim() || 'Trakteer Primary',
          creator_user_id: creatorUserId.trim(),
          webhook_secret: providerSecret,
          native_webhook_token: providerNativeToken,
        }),
      });
      setProviderSecret('');
      setProviderNativeToken('');
      setConnector({
        configured: result.configured,
        checkout_ready: result.checkout_ready,
        creator_user_id: result.creator_user_id,
        display_name: result.display_name,
        hmac_secret_configured: result.hmac_secret_configured,
        native_webhook_token_configured: result.native_webhook_token_configured,
        native_token_source: result.native_token_source,
        is_active: 1,
        endpoint: '/api/v1/webhooks/trakteer',
      });
      setNotice('Creator ID dan kredensial webhook tersimpan terenkripsi. Token tidak ditampilkan kembali.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan connector.');
    } finally {
      setSavingConnector(false);
    }
  };

  const replayDelivery = async (deliveryId: string) => {
    setReplayingId(deliveryId);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/v1/webhooks/replay', adminKey, {
        method: 'POST',
        body: JSON.stringify({ delivery_id: deliveryId }),
      });
      setNotice('Webhook dimasukkan kembali ke antrean retry.');
      await loadModule();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replay webhook gagal.');
    } finally {
      setReplayingId('');
    }
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(''), 1800);
    } catch {
      setError('Clipboard tidak tersedia di browser ini.');
    }
  };

  const renderOverview = () => {
    const summary = overview?.summary;
    const stats = [
      { label: 'Pembayaran PAID', value: summary ? `${summary.payments_paid} / ${summary.payments_total}` : '—', meta: 'Berasal dari event provider terverifikasi', icon: CheckCircle2, tone: 'green' },
      { label: 'Nilai terverifikasi', value: summary ? formatCurrency(summary.paid_amount_idr) : '—', meta: 'Total nominal status PAID', icon: ArrowUpRight, tone: 'blue' },
      { label: 'Menunggu pembayaran', value: summary ? String(summary.payments_pending) : '—', meta: 'Belum ada event settlement sah', icon: Clock3, tone: 'amber' },
      { label: 'Webhook perlu perhatian', value: summary ? String(summary.deliveries_pending + summary.deliveries_dead) : '—', meta: `${summary?.deliveries_dead ?? 0} dead-letter`, icon: Activity, tone: 'rose' },
    ];
    return <>
      <section className="hero-panel">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-indicator" /> PAYMENT ORCHESTRATION / D1</div>
          <h2>Semua pembayaran,<br /><em>satu jalur tepercaya.</em></h2>
          <p>CGS Payment Hub merutekan settlement provider ke aplikasi Anda. Checkout tetap di pay.cgs.my.id; tidak ada redirect ke Trakteer.</p>
          <div className="hero-actions">
            <button className="button button--primary" onClick={() => openModule('webhooks')}><Webhook size={16} /> Pantau webhook</button>
            <button className="button button--ghost" onClick={() => openModule('docs')}><BookOpen size={16} /> Buka API Docs</button>
          </div>
        </div>
        <div className="hero-mark" aria-hidden="true"><div className="hero-ring hero-ring--one" /><div className="hero-ring hero-ring--two" /><div className="hero-orbit"><span /><i /><b /></div><div className="hero-core"><GitFork size={29} /></div><span className="orbit-caption orbit-caption--top">D1 / bin-pay</span><span className="orbit-caption orbit-caption--bottom">HMAC VERIFIED</span></div>
      </section>
      <div className="stat-grid">
        {stats.map(({ label, value, meta, icon: Icon, tone }) => <article className={`stat-card stat-card--${tone}`} key={label}>
          <div className="stat-top"><span>{label}</span><span className="stat-icon"><Icon size={17} /></span></div>
          <strong>{value}</strong><small>{meta}</small>
        </article>)}
      </div>
      <div className="content-grid content-grid--overview">
        <section className="panel panel--wide">
          <div className="panel-heading"><div><span className="eyebrow">RECENT DELIVERY</span><h3>Webhook Monitor</h3></div><button className="text-button" onClick={() => openModule('webhooks')}>Lihat semua <ArrowUpRight size={14} /></button></div>
          {!connected ? <ConnectPrompt /> : deliveries.length === 0 ? <EmptyState title="Belum ada webhook" detail="Delivery akan tampil setelah payment menerima event provider terverifikasi." /> : <DeliveryTable rows={deliveries.slice(0, 6)} onReplay={replayDelivery} replayingId={replayingId} />}
        </section>
        <section className="panel panel--side">
          <div className="panel-heading"><div><span className="eyebrow">PROVIDER STATUS</span><h3>Trakteer Connector</h3></div><Link2 size={18} className="icon-dim" /></div>
          <div className="connector-status"><span className={`status-light ${overview?.trakteer.checkout_ready ? 'status-light--on' : ''}`} /><div><strong>{overview?.trakteer.checkout_ready ? 'Checkout siap' : 'Belum lengkap'}</strong><small>{overview?.trakteer.display_name ?? 'Atur Creator ID dan webhook secret'}</small></div></div>
          <div className="mini-facts"><div><span>Ingress endpoint</span><code>/api/v1/webhooks/trakteer</code></div><div><span>Database</span><code>D1 · bin-pay</code></div></div>
          <button className="button button--secondary button--full" onClick={() => openModule('connector')}>Konfigurasi connector <ArrowUpRight size={14} /></button>
        </section>
      </div>
      <div className="policy-note"><ShieldCheck size={17} /><span><strong>Arah webhook:</strong> ingress Trakteer memakai token statis <code>X-Webhook-Token</code>; relay keluar ke aplikasi memakai HMAC per-app <code>X-CGS-Signature</code> dengan <code>whSecret</code> aplikasi. Token ingress native hanya mendapat acknowledgment; status <code>PAID</code> tetap mensyaratkan event settlement terverifikasi dan kecocokan referensi, nominal, serta currency.</span></div>
    </>;
  };

  const renderConnector = () => <div className="content-grid content-grid--connector">
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">PROVIDER INGRESS</span><h3>Trakteer Connector</h3></div><span className={statusClass(connector?.configured ? 'ACTIVE' : 'PENDING')}>{connector?.configured ? 'ACTIVE' : 'NOT CONFIGURED'}</span></div>
      <p className="panel-intro">Ingress Trakteer memakai token statis <code>X-Webhook-Token</code>, bukan HMAC dari Trakteer. Token Worker <code>TRAKTEER_WEBHOOK_TOKEN</code> menjadi sumber utama; jika belum disetel, token terenkripsi di connector dipakai sebagai fallback.</p>
      {connector?.configured && <div className="connected-banner"><CheckCircle2 size={17} /><span>Webhook terpasang sebagai <strong>{connector.display_name}</strong><small>{connector.checkout_ready ? 'Checkout siap' : 'Isi Creator user ID untuk mengaktifkan pembuatan checkout'} · diperbarui {formatDate(connector.updated_at)}</small></span></div>}
      <form className="form-stack" onSubmit={saveConnector}>
        <label>Nama koneksi<input value={connectorName} onChange={(event) => setConnectorName(event.target.value)} maxLength={100} placeholder="Trakteer Primary" /></label>
        <label>Creator user ID<input value={creatorUserId} onChange={(event) => setCreatorUserId(event.target.value)} maxLength={100} placeholder="ID kreator Trakteer — bukan slug/URL" autoComplete="off" /></label>
        <label>HMAC secret trusted settlement adapter (bukan token native Trakteer)<input type="password" value={providerSecret} onChange={(event) => setProviderSecret(event.target.value)} minLength={31} maxLength={256} placeholder={connector?.hmac_secret_configured ? 'Kosongkan untuk mempertahankan secret saat ini' : 'Minimal 31 karakter'} autoComplete="new-password" /></label>
        {connector?.native_token_source === 'worker_secret' ? <div className="form-hint"><LockKeyhole size={15} /><span>Token ingress aktif berasal dari Worker secret <code>TRAKTEER_WEBHOOK_TOKEN</code>; token dari D1 tidak dipakai selama secret Worker tersedia.</span></div> : <label>Token ingress Trakteer · <code>X-Webhook-Token</code><input type="password" value={providerNativeToken} onChange={(event) => setProviderNativeToken(event.target.value)} maxLength={256} placeholder={connector?.native_webhook_token_configured ? 'Kosongkan untuk mempertahankan token saat ini' : 'Masukkan token Trakteer yang sudah ada'} autoComplete="new-password" /></label>}
        <div className="form-hint"><LockKeyhole size={15} /><span>Ingress native memakai <code>X-Webhook-Token</code> statis. HMAC secret di atas hanya untuk trusted settlement adapter—bukan signature dari Trakteer. Callback keluar memakai <code>X-CGS-Signature</code> dengan <code>whSecret</code> masing-masing aplikasi; semua secret itu berbeda.</span></div>
        <button className="button button--primary" type="submit" disabled={!connected || savingConnector}>{savingConnector ? <RefreshCw className="spin" size={15} /> : <Save size={15} />}{savingConnector ? 'Menyimpan…' : connector?.configured ? 'Simpan konfigurasi' : 'Simpan connector'}</button>
      </form>
    </section>
    <section className="panel panel--dark">
      <span className="eyebrow">AUTHENTICATION BY DIRECTION</span><h3>Ingress vs outgoing relay</h3>
      <p>Token ingress Trakteer dan signature callback aplikasi adalah kredensial terpisah. Jangan menyalin token Trakteer ke konfigurasi HMAC aplikasi.</p>
      <div className="endpoint-card"><span>POST</span><code>https://pay.cgs.my.id/api/v1/webhooks/trakteer</code><button aria-label="Salin endpoint" onClick={() => void copy('endpoint', 'https://pay.cgs.my.id/api/v1/webhooks/trakteer')}>{copied === 'endpoint' ? <CheckCircle2 size={15} /> : <Copy size={15} />}</button></div>
      <ul className="check-list"><li><CheckCircle2 size={15} /> <strong>Trakteer → CGS:</strong> statis <code>X-Webhook-Token</code>, diperiksa terhadap Worker secret <code>TRAKTEER_WEBHOOK_TOKEN</code> atau fallback terenkripsi D1. Token valid mendapat acknowledgment <code>202</code>; native event tidak mengubah status payment.</li><li><CheckCircle2 size={15} /> <strong>CGS → aplikasi:</strong> HMAC-SHA256 <code>X-CGS-Signature</code> menggunakan <code>whSecret</code> milik aplikasi tujuan, misalnya Quran Digital atau Buku Tamu.</li><li><CheckCircle2 size={15} /> Settlement tetap hanya menerima event ternormalisasi dari trusted adapter dengan HMAC valid, referensi, nominal, dan currency yang cocok persis. Header adapter ini bukan signature yang dikirim Trakteer.</li><li><AlertTriangle size={15} /> Token ingress, secret HMAC adapter, dan whSecret aplikasi memiliki fungsi berbeda; jangan gunakan sebagai pengganti satu sama lain.</li></ul>
    </section>
  </div>;

  const renderWebhooks = () => <section className="panel">
    <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">OUTBOUND EVENT DELIVERY</span><h3>Webhook Monitor</h3></div><div className="table-actions"><label className="select-wrap"><span>Filter</span><select value={deliveryFilter} onChange={(event) => setDeliveryFilter(event.target.value)}><option value="">Semua status</option><option value="PENDING">Pending</option><option value="IN_FLIGHT">In flight</option><option value="DELIVERED">Delivered</option><option value="DEAD">Dead letter</option></select><ChevronDown size={14} /></label><button className="button button--icon" disabled={loading} onClick={() => void loadModule()} aria-label="Refresh webhook"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div></div>
    <p className="panel-intro">Relay ditandatangani dengan HMAC-SHA256 dan dikirim dengan retry exponential backoff. Redirect HTTP tidak diikuti.</p>
    {!connected ? <ConnectPrompt /> : deliveries.length === 0 ? <EmptyState title="Antrean kosong" detail="Belum ada delivery yang cocok dengan filter." /> : <DeliveryTable rows={deliveries} onReplay={replayDelivery} replayingId={replayingId} />}
  </section>;

  const renderAudit = () => <section className="panel">
    <div className="panel-heading"><div><span className="eyebrow">IMMUTABLE OPERATIONS TRAIL</span><h3>Audit Logs</h3></div><button className="button button--icon" disabled={loading} onClick={() => void loadModule()} aria-label="Refresh audit log"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div>
    <p className="panel-intro">Perubahan connector, aplikasi, transisi pembayaran terverifikasi, dan hasil relay dicatat tanpa menyimpan secret atau raw payload provider.</p>
    {!connected ? <ConnectPrompt /> : auditLogs.length === 0 ? <EmptyState title="Belum ada aktivitas" detail="Audit log akan muncul setelah ada operasi admin atau event provider." /> : <div className="table-scroll"><table><thead><tr><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Target</th><th>Ringkasan</th></tr></thead><tbody>{auditLogs.map((log) => <tr key={log.id}><td className="nowrap">{formatDate(log.created_at)}</td><td><span className="actor-pill">{log.actor_name || log.actor_type}</span></td><td><code>{log.action}</code></td><td>{log.target_type}<small className="table-subline">{log.target_id || '—'}</small></td><td className="metadata-cell">{formatMetadata(log.metadata_json)}</td></tr>)}</tbody></table></div>}
  </section>;

  const renderDocs = () => <div className="docs-layout">
    <section className="panel docs-main">
      <div className="panel-heading"><div><span className="eyebrow">SERVER-TO-SERVER</span><h3>REST API v1</h3></div><span className="badge badge--blue">Cloudflare Workers</span></div>
      <p className="panel-intro">API key aplikasi hanya boleh digunakan pada backend aplikasi. Jangan letakkan secret di frontend browser, aplikasi mobile, atau repository publik.</p>
      <DocBlock method="GET" path="/api/v1/payment-methods" note="Metode Trakteer yang saat ini tersedia." code={`curl https://pay.cgs.my.id/api/v1/payment-methods`} onCopy={copy} copied={copied} />
      <DocBlock method="POST" path="/api/v1/payments/create" note="Buat sesi Trakteer dan checkout CGS. amount dalam IDR; harus kelipatan harga unit kecuali rounding:up. Wajib Idempotency-Key." code={`curl -X POST https://pay.cgs.my.id/api/v1/payments/create \\
  -H 'Authorization: Bearer cgs_live_<server-secret>' \\
  -H 'Idempotency-Key: order-2026-001' \\
  -H 'Content-Type: application/json' \\
  -d '{"app_id":"app_<id>","amount":15000,"currency":"IDR","payment_method":"qris","external_reference":"ORDER-001"}'`} onCopy={copy} copied={copied} />
      <DocBlock method="GET" path="/api/v1/payments/{payment_id}" note="Ambil status pembayaran milik aplikasi yang sama." code={`curl https://pay.cgs.my.id/api/v1/payments/pay_<id> \\
  -H 'Authorization: Bearer cgs_live_<server-secret>'`} onCopy={copy} copied={copied} />
      <DocBlock method="GET" path="/api/v1/orders/{order_id}/status" note="Polling status order. `PAID` hanya setelah provider webhook lolos verifikasi." code={`curl https://pay.cgs.my.id/api/v1/orders/ord_<id>/status \\
  -H 'Authorization: Bearer cgs_live_<server-secret>'`} onCopy={copy} copied={copied} />
      <DocBlock method="POST" path="/api/v1/webhooks/replay" note="Khusus admin. Mengantrikan ulang delivery webhook." code={`curl -X POST https://pay.cgs.my.id/api/v1/webhooks/replay \\
  -H 'X-Admin-Key: <admin-secret>' \\
  -H 'Content-Type: application/json' \\
  -d '{"delivery_id":"whd_<id>"}'`} onCopy={copy} copied={copied} />
    </section>
    <aside className="panel panel--dark docs-aside"><span className="eyebrow">OUTBOUND APP RELAY</span><h3>HMAC Outgoing Relay · X-CGS-Signature</h3><p>CGS menandatangani callback keluar memakai <code>whSecret</code> khusus aplikasi tujuan. Secret ini berbeda dari token ingress Trakteer <code>X-Webhook-Token</code>; secret aplikasi ditampilkan sekali saat kredensial aplikasi dibuat.</p><p>Verifikasi timestamp dan signature sebagai <code>HMAC_SHA256(whSecret, timestamp + "." + rawBody)</code>, gunakan perbandingan constant-time, dan terapkan deduplikasi event.</p><div className="code-card"><pre>{`const raw = await request.text();
const ts = request.headers.get('x-cgs-timestamp');
const sig = request.headers.get('x-cgs-signature');
// HMAC_SHA256(appWhSecret, ts + '.' + raw)
// Bandingkan constant-time; proses idempotently.`}</pre></div><div className="security-callout"><ShieldCheck size={16} /><span>Event ID stabil di seluruh retry. Simpan processed event ID agar efek bisnis tidak terulang.</span></div></aside>
  </div>;

  const renderSettings = () => <div className="content-grid content-grid--settings">
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">RUNTIME HEALTH</span><h3>Settings & Configuration</h3></div><button className="button button--icon" disabled={loading} onClick={() => void loadModule()} aria-label="Refresh settings"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div>
      {!connected ? <ConnectPrompt /> : !settings ? <EmptyState title="Memuat konfigurasi" detail="Status binding akan tampil setelah API merespons." /> : <div className="settings-list">
        <SettingRow title="Environment" value={settings.environment} ok={settings.environment === 'production'} />
        <SettingRow title="Canonical checkout host" value={settings.public_base_url || 'Belum diset'} ok={Boolean(settings.public_base_url)} />
        <SettingRow title="Database binding" value={settings.d1_binding} ok={settings.d1_ready} />
        <SettingRow title="Credential encryption" value={settings.encryption_key_configured ? 'Configured · AES-GCM' : 'Missing'} ok={settings.encryption_key_configured} />
        <SettingRow title="Checkout token secret" value={settings.checkout_token_secret_configured ? 'Configured' : 'Missing'} ok={settings.checkout_token_secret_configured} />
        <SettingRow title="Trakteer ingress token · X-Webhook-Token" value={settings.trakteer_webhook_token_source} ok={settings.trakteer_webhook_token_configured} />
        <SettingRow title="Trakteer checkout" value={settings.trakteer_checkout_ready ? 'Ready · @fomnn/trakteer 0.0.3' : 'Creator user ID missing'} ok={settings.trakteer_checkout_ready} />
        <SettingRow title="Admin key" value={settings.admin_key_configured ? 'Configured · memory-only in UI' : 'Missing'} ok={settings.admin_key_configured} />
      </div>}
    </section>
    <section className="panel panel--dark">
      <span className="eyebrow">SESSION SECURITY</span><h3>Kunci admin</h3>
      <p>Kunci admin hanya berada di memori tab aktif; UI tidak memakai localStorage atau cookie untuk menyimpannya.</p>
      <div className="session-card"><KeyRound size={17} /><span>{connected ? 'Admin session aktif pada tab ini.' : 'Belum terhubung.'}</span><button className="button button--secondary" onClick={connected ? disconnect : () => document.getElementById('admin-key')?.focus()}>{connected ? 'Putuskan' : 'Masukkan key'}</button></div>
      <div className="security-callout"><ShieldCheck size={16} /><span><strong>Ingress Trakteer:</strong> <code>X-Webhook-Token</code> statis; sumber aktif: {settings?.trakteer_webhook_token_source ?? 'Worker secret atau fallback connector terenkripsi'}. Ini bukan HMAC Trakteer.</span></div>
      <div className="security-callout"><Webhook size={16} /><span><strong>Outgoing relay:</strong> <code>X-CGS-Signature</code> HMAC memakai <code>whSecret</code> terpisah untuk tiap aplikasi tujuan.</span></div>
      <div className="security-callout"><AlertTriangle size={16} /><span>Batasi endpoint admin dengan Cloudflare Access atau kebijakan jaringan. Jangan menanam admin key ke kode frontend.</span></div>
    </section>
  </div>;

  const content = activeModule === 'overview' ? renderOverview()
    : activeModule === 'connector' ? renderConnector()
      : activeModule === 'webhooks' ? renderWebhooks()
        : activeModule === 'audit' ? renderAudit()
          : activeModule === 'docs' ? renderDocs()
            : renderSettings();

  return <div className="app-shell">
    <aside className={`sidebar ${drawerOpen ? 'sidebar--open' : ''}`}>
      <div className="brand-lockup"><div className="brand-mark"><GitFork size={21} /></div><div><strong>CGS<span>PAY</span></strong><small>PAYMENT HUB</small></div><button className="mobile-close" onClick={() => setDrawerOpen(false)} aria-label="Tutup menu"><X size={19} /></button></div>
      <div className="workspace-switch"><span className="workspace-avatar">C</span><span><strong>CGS Workspace</strong><small>pay.cgs.my.id</small></span><ChevronDown size={15} /></div>
      <div className="nav-label">WORKSPACE</div>
      <nav className="main-nav" aria-label="Modul hub">
        {MODULES.map(({ id, label, description, icon: Icon }) => <button key={id} className={`nav-item ${activeModule === id ? 'nav-item--active' : ''}`} onClick={() => openModule(id)}><span className="nav-icon"><Icon size={17} /></span><span className="nav-copy"><strong>{label}</strong><small>{description}</small></span>{activeModule === id && <span className="nav-active-dot" />}</button>)}
      </nav>
      <div className="sidebar-bottom"><div className="binding-card"><div className="binding-head"><Server size={15} /><span>Worker Runtime</span><i /></div><strong>Cloudflare Workers</strong><small>Database · D1 <code>bin-pay</code></small><div className="binding-foot"><span className="live-indicator" /> {overview?.environment?.toUpperCase() ?? 'STATUS CHECK'}</div></div><div className="sidebar-help"><span>Butuh bantuan?</span><button onClick={() => openModule('docs')}>Buka dokumentasi <ArrowUpRight size={13} /></button></div></div>
    </aside>
    {drawerOpen && <button className="sidebar-backdrop" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)} />}
    <main className="main-area">
      <header className="topbar"><div className="topbar-left"><button className="mobile-menu" onClick={() => setDrawerOpen(true)} aria-label="Buka menu"><Menu size={20} /></button><div className="breadcrumbs"><span>Workspace</span><b>/</b><strong>{selectedModule.label}</strong></div></div><div className="topbar-right"><div className="region-chip"><span className="live-indicator" /> CLOUDFLARE EDGE</div><form className="auth-form" onSubmit={connect}><label htmlFor="admin-key"><KeyRound size={14} /><span className="sr-only">Kunci admin</span></label><input id="admin-key" aria-label="Kunci admin" type="password" value={adminKey} onChange={(event) => setAdminKey(event.target.value)} placeholder="Admin key" autoComplete="off" /><button type="submit" disabled={connecting || !adminKey.trim()}>{connecting ? <RefreshCw size={14} className="spin" /> : connected ? 'Connected' : 'Connect'}</button></form></div></header>
      <div className="page-content"><div className="page-heading"><div><div className="eyebrow">CGS PAYMENT ORCHESTRATION <span className="heading-divider">/</span> <span className="heading-current">{selectedModule.label.toUpperCase()}</span></div><h1>{activeModule === 'overview' ? 'Payment operations' : selectedModule.label}</h1><p>{activeModule === 'overview' ? 'Ringkasan transaksi, verifikasi provider, dan pengiriman event ke aplikasi.' : selectedModule.description}</p></div><div className="page-heading-meta"><span className="env-pill"><span className="live-indicator" /> {overview?.environment?.toUpperCase() ?? 'WORKER'}</span><button className="button button--icon" aria-label="Refresh data" onClick={() => void loadModule()} disabled={!connected || loading}><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div></div>
        {error && <div className="alert alert--error"><AlertTriangle size={16} /><span>{error}</span><button onClick={() => setError('')} aria-label="Tutup"><X size={14} /></button></div>}
        {notice && <div className="alert alert--success"><CheckCircle2 size={16} /><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Tutup"><X size={14} /></button></div>}
        {!connected && <div className="connect-strip"><LockKeyhole size={16} /><span>Hubungkan dengan admin key untuk membaca atau mengubah konfigurasi. Key tidak disimpan setelah tab ditutup.</span><button onClick={() => document.getElementById('admin-key')?.focus()}>Masukkan key <ArrowUpRight size={13} /></button></div>}
        {content}
        <footer className="app-footer"><span>CGS PAYMENT HUB <i>·</i> WORKER + D1</span><span><ShieldCheck size={13} /> Trust the signed event, not the client.</span></footer>
      </div>
    </main>
  </div>;
}

function ConnectPrompt() {
  return <div className="connect-prompt"><div className="prompt-icon"><LockKeyhole size={18} /></div><div><strong>Data admin terkunci</strong><span>Masukkan admin key di header untuk memuat data dari D1.</span></div></div>;
}

function DeliveryTable({ rows, onReplay, replayingId }: { rows: Delivery[]; onReplay: (id: string) => void; replayingId: string }) {
  return <div className="table-scroll"><table><thead><tr><th>Aplikasi / Delivery</th><th>Status</th><th>Percobaan</th><th>HTTP</th><th>Update</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.app_name}</strong><small className="table-subline">{row.id} · payment {row.payment_id}</small><small className="table-subline table-url">{row.target_url}</small></td><td><span className={statusClass(row.status)}>{row.status.replace('_', ' ')}</span>{row.last_error && <small className="table-subline table-error">{row.last_error}</small>}</td><td>{row.attempt_count} / {row.max_attempts}</td><td>{row.last_http_status ?? '—'}</td><td className="nowrap">{formatDate(row.updated_at)}</td><td>{row.status !== 'IN_FLIGHT' && <button className="button button--icon table-replay" onClick={() => onReplay(row.id)} disabled={replayingId === row.id} title="Masukkan kembali ke antrean"><RotateCw size={14} className={replayingId === row.id ? 'spin' : ''} /></button>}</td></tr>)}</tbody></table></div>;
}

function SettingRow({ title, value, ok }: { title: string; value: string; ok: boolean }) {
  return <div className="setting-row"><div><strong>{title}</strong><small>{value}</small></div>{ok ? <CheckCircle2 size={17} className="color-green" /> : <AlertTriangle size={17} className="color-amber" />}</div>;
}

function formatMetadata(value: string): string {
  try {
    const object = JSON.parse(value) as Record<string, unknown>;
    const entries = Object.entries(object).slice(0, 4).map(([key, child]) => `${key}: ${String(child)}`);
    return entries.join(' · ') || '—';
  } catch {
    return '—';
  }
}

function DocBlock({ method, path, note, code, onCopy, copied }: { method: string; path: string; note: string; code: string; onCopy: (label: string, value: string) => void; copied: string }) {
  const label = `${method} ${path}`;
  return <article className="doc-block"><div className="doc-route"><span className={`method method--${method.toLowerCase()}`}>{method}</span><code>{path}</code><button className="copy-button" onClick={() => void onCopy(label, code)} aria-label={`Salin ${label}`}>{copied === label ? <CheckCircle2 size={14} /> : <Copy size={14} />}</button></div><p>{note}</p><pre>{code}</pre></article>;
}

export default App;
