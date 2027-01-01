import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isQrisPaymentMethod, paymentMethodCategoryLabel } from './payment-method-labels';
import { PaymentMethodName } from './payment-method-brand';
import { IntegrationGuide } from './IntegrationGuide';
import { Tutorial } from './Tutorial';
import { currentCgsOrigin } from './cgs-url';
import { useThemePreference } from './theme';
import ThemeToggle from './ThemeToggle';
import { apiRequest } from './api';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock3,
  Copy,
  FileClock,
  GitFork,
  GraduationCap,
  HeartHandshake,
  KeyRound,
  LayoutDashboard,
  Link2,
  LockKeyhole,
  Menu,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  Webhook,
  WifiOff,
  X,
} from 'lucide-react';

type ModuleId = 'overview' | 'mutations' | 'apps' | 'application' | 'webhooks' | 'connector' | 'audit' | 'tutorial' | 'docs' | 'settings';
type DeliveryStatus = 'PENDING' | 'IN_FLIGHT' | 'DELIVERED' | 'DEAD';
type AppStatus = 'ACTIVE' | 'SUSPENDED';

interface Summary {
  payments_total: number;
  payments_paid: number;
  payments_pending: number;
  paid_amount_idr: number;
  deliveries_total: number;
  deliveries_pending: number;
  deliveries_dead: number;
}

interface PublicPaymentMethod {
  id: string;
  label: string;
  status: 'available' | 'disabled';
  description: string;
  group_label: string;
  gateway: string | null;
  min_price: number | null;
  max_price: number | null;
  fee: number | null;
  fee_percent: number | null;
}

interface OverviewData {
  environment: string;
  public_base_url: string | null;
  summary: Summary;
  trakteer: { configured: boolean; checkout_ready?: boolean; creator_user_id?: string | null; display_name?: string; updated_at?: string };
  recent_deliveries: Delivery[];
  payment_transition_policy: string;
}

export interface Delivery {
  id: string;
  app_id: string;
  app_name: string;
  payment_id: string;
  event_id: string | null;
  target_url: string;
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string;
  last_http_status: number | null;
  latency_ms?: number | null;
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

interface PaymentEvent {
  id: string;
  provider_event_id: string;
  event_type: string;
  payment_id: string | null;
  amount: number | null;
  currency: string | null;
  provider_reference: string | null;
  disposition: string;
  signature_verified: number;
  auth_verified: number;
  auth_method: string;
  received_at: string;
  processed_at: string | null;
}

interface PaymentRecord {
  id: string;
  app_id: string;
  app_name: string;
  app_slug: string;
  external_reference: string | null;
  reference_code: string;
  amount: number;
  requested_amount?: number | null;
  currency: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED' | 'FAILED';
  provider_reference: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
}

interface Application {
  id: string;
  slug: string;
  prefix: string | null;
  name: string;
  description: string | null;
  website_url: string | null;
  webhook_url: string | null;
  webhook_secret_fingerprint: string | null;
  webhook_secret_pending_fingerprint: string | null;
  webhook_secret_rotation_pending: boolean;
  webhook_secret_pending_created_at: string | null;
  webhook_secret_pending_last_tested_at: string | null;
  webhook_secret_pending_verified_at: string | null;
  webhook_secret_pending_last_test_http_status: number | null;
  webhook_secret_pending_last_test_latency_ms: number | null;
  webhook_secret_pending_last_test_error: string | null;
  api_key_rotation_pending: boolean;
  status: AppStatus;
  trakteer_settings_enabled: boolean;
  trakteer_is_anonym: boolean;
  trakteer_is_private: boolean;
  trakteer_is_showing_email: boolean;
  trakteer_support_message_enabled: boolean;
  trakteer_support_message_template: string;
  trakteer_random_name_enabled: boolean;
  trakteer_random_message_enabled: boolean;
  webhook_verification_status: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
  webhook_last_tested_at: string | null;
  webhook_verified_at: string | null;
  webhook_last_test_http_status: number | null;
  webhook_last_test_latency_ms: number | null;
  webhook_last_test_error: string | null;
  created_at: string;
  updated_at: string;
  active_credentials: number;
  order_count: number;
  payment_count: number;
  delivery_count: number;
  sandbox_enabled: boolean;
  sandbox_application_id: string | null;
  sandbox_webhook_url: string | null;
  sandbox_webhook_verification_status: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
  sandbox_webhook_last_tested_at: string | null;
  sandbox_webhook_verified_at: string | null;
  sandbox_webhook_last_test_http_status: number | null;
  sandbox_webhook_last_test_latency_ms: number | null;
  sandbox_webhook_last_test_error: string | null;
  sandbox_active_credentials: number;
  sandbox_order_count: number;
  sandbox_payment_count: number;
  sandbox_delivery_count: number;
}

interface ApplicationCredentials {
  applicationId: string;
  applicationName: string;
  title?: string;
  api_key_environment_variable?: string;
  webhook_secret_environment_variable?: string;
  sandbox?: boolean;
  api_key?: string;
  webhook_secret?: string;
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

interface DeliverySummary {
  total: number;
  pending: number;
  in_flight: number;
  delivered: number;
  dead: number;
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

const PRIMARY_MODULES = [
  { id: 'overview' as const, label: 'Ikhtisar', description: 'Operasional pembayaran', icon: LayoutDashboard },
  { id: 'mutations' as const, label: 'Mutasi', description: 'Riwayat pembayaran', icon: Activity },
  { id: 'apps' as const, label: 'Daftar aplikasi', description: 'Aplikasi yang terhubung', icon: Server },
  { id: 'application' as const, label: 'Aplikasi', description: 'Detail dan konfigurasi aplikasi', icon: Settings },
  { id: 'webhooks' as const, label: 'Webhook keluar', description: 'Pengiriman dan percobaan ulang', icon: Webhook },
];

const ADVANCED_MODULES = [
  { id: 'tutorial' as const, label: 'Panduan', description: 'Pendaftaran aplikasi dan uji webhook', icon: GraduationCap },
  { id: 'connector' as const, label: 'Koneksi Trakteer', description: 'Webhook masuk dan kredensial', icon: Link2 },
  { id: 'audit' as const, label: 'Log audit', description: 'Jejak perubahan dan event pembayaran', icon: FileClock },
  { id: 'docs' as const, label: 'Dokumentasi API', description: 'Endpoint dan format tanda tangan', icon: BookOpen },
  { id: 'settings' as const, label: 'Pengaturan', description: 'Konfigurasi dan keamanan layanan', icon: Settings },
];

const ALL_MODULES = [...PRIMARY_MODULES, ...ADVANCED_MODULES];
const PERSISTED_FILTERS = {
  'payment-status-filter': ['', 'PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED'],
  'delivery-status-filter': ['', 'PENDING', 'IN_FLIGHT', 'DELIVERED', 'DEAD'],
} as const;

function readPreference(key: string, allowedValues?: readonly string[]): string {
  try {
    const value = window.localStorage.getItem(`cgs-payment-hub-${key}`) ?? '';
    return allowedValues && !allowedValues.includes(value) ? '' : value;
  } catch {
    return '';
  }
}

function savePreference(key: string, value: string): void {
  try {
    window.localStorage.setItem(`cgs-payment-hub-${key}`, value);
  } catch {
    // Preferences are optional; financial data and credentials are never stored here.
  }
}

function readActiveModule(): ModuleId {
  const value = readPreference('active-module');
  return ALL_MODULES.some((item) => item.id === value) ? value as ModuleId : 'overview';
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

function applicationHasHistory(application: Application): boolean {
  return application.order_count > 0 || application.payment_count > 0 || application.delivery_count > 0 ||
    application.sandbox_order_count > 0 || application.sandbox_payment_count > 0 || application.sandbox_delivery_count > 0;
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
    case 'CANCELLED':
      return 'badge badge--red';
    default:
      return 'badge badge--muted';
  }
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state"><CircleDashed size={20} /><strong>{title}</strong><span>{detail}</span></div>;
}

function App() {
  const [activeModule, setActiveModule] = useState<ModuleId>(() => readActiveModule());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [theme, setTheme] = useThemePreference();
  const [adminKey, setAdminKey] = useState('');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [connector, setConnector] = useState<ConnectorData['connector'] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [deliverySummary, setDeliverySummary] = useState<DeliverySummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<PaymentEvent[]>([]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState(() => readPreference('payment-status-filter', PERSISTED_FILTERS['payment-status-filter']));
  const [paymentApplicationFilter, setPaymentApplicationFilter] = useState(() => readPreference('payment-application-filter').slice(0, 180));
  const [deliveryApplicationFilter, setDeliveryApplicationFilter] = useState(() => readPreference('delivery-application-filter').slice(0, 180));
  const [applications, setApplications] = useState<Application[]>([]);
  const [selectedApplicationId, setSelectedApplicationId] = useState(() => readPreference('selected-application-id').slice(0, 180));
  const [applicationSearch, setApplicationSearch] = useState(() => readPreference('application-search').slice(0, 200));
  const [applicationDraft, setApplicationDraft] = useState({
    prefix: '', name: '', description: '', website_url: '', webhook_url: '', status: 'ACTIVE' as AppStatus,
    trakteer_settings_enabled: false,
    trakteer_is_anonym: true,
    trakteer_is_private: true,
    trakteer_is_showing_email: false,
    trakteer_support_message_enabled: false,
    trakteer_support_message_template: '',
    trakteer_random_name_enabled: false,
    trakteer_random_message_enabled: false,
  });
  const [createAppOpen, setCreateAppOpen] = useState(false);
  const [newAppName, setNewAppName] = useState('');
  const [newAppSlug, setNewAppSlug] = useState('');
  const [newAppPrefix, setNewAppPrefix] = useState('');
  const [newAppDescription, setNewAppDescription] = useState('');
  const [newAppWebsiteUrl, setNewAppWebsiteUrl] = useState('');
  const [newAppWebhookUrl, setNewAppWebhookUrl] = useState('');
  const [savingApplication, setSavingApplication] = useState(false);
  const [checkingWebhook, setCheckingWebhook] = useState(false);
  const [rotatingApiKey, setRotatingApiKey] = useState(false);
  const [issuingSandboxCredentials, setIssuingSandboxCredentials] = useState(false);
  const [savingSandboxWebhook, setSavingSandboxWebhook] = useState(false);
  const [checkingSandboxWebhook, setCheckingSandboxWebhook] = useState(false);
  const [sandboxWebhookUrl, setSandboxWebhookUrl] = useState('');
  const [refreshingAppStatus, setRefreshingAppStatus] = useState(false);
  const [rotatingWebhookSecret, setRotatingWebhookSecret] = useState(false);
  const [confirmingWebhookSecretRotation, setConfirmingWebhookSecretRotation] = useState(false);
  const [deletingApplication, setDeletingApplication] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<ApplicationCredentials | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [deliveryFilter, setDeliveryFilter] = useState(() => readPreference('delivery-status-filter', PERSISTED_FILTERS['delivery-status-filter']));
  const [connectorName, setConnectorName] = useState('Koneksi Trakteer utama');
  const [creatorUserId, setCreatorUserId] = useState('');
  const [providerSecret, setProviderSecret] = useState('');
  const [providerNativeToken, setProviderNativeToken] = useState('');
  const [savingConnector, setSavingConnector] = useState(false);
  const [replayingId, setReplayingId] = useState('');
  const [copied, setCopied] = useState('');

  const selectedModule = useMemo(() => ALL_MODULES.find((item) => item.id === activeModule) ?? PRIMARY_MODULES[0], [activeModule]);
  const selectedApplication = useMemo(() => applications.find((application) => application.id === selectedApplicationId) ?? null, [applications, selectedApplicationId]);
  const webhookUrlMatchesSaved = Boolean(selectedApplication) &&
    applicationDraft.webhook_url.trim() === (selectedApplication?.webhook_url ?? '');
  const visibleWebhookVerificationStatus = webhookUrlMatchesSaved
    ? selectedApplication?.webhook_verification_status ?? 'UNVERIFIED'
    : 'UNVERIFIED';
  const filteredApplications = useMemo(() => {
    const query = applicationSearch.trim().toLocaleLowerCase();
    if (!query) return applications;
    return applications.filter((application) => `${application.name} ${application.slug} ${application.prefix ?? ''} ${application.description ?? ''}`.toLocaleLowerCase().includes(query));
  }, [applications, applicationSearch]);
  const filteredPayments = useMemo(() => paymentStatusFilter
    ? payments.filter((payment) => payment.status === paymentStatusFilter)
    : payments, [payments, paymentStatusFilter]);
  const environmentLabel = overview?.environment?.toUpperCase() ?? (
    !connected ? 'BELUM TERHUBUNG' : loading ? 'MEMUAT DATA' : error ? 'GAGAL MEMUAT' : 'MENUNGGU DATA'
  );

  const loadModule = useCallback(async () => {
    if (!connected || activeModule === 'tutorial' || activeModule === 'docs') return;
    setLoading(true);
    setError('');
    try {
      if (activeModule === 'overview') {
        const [summaryResult, deliveriesResult] = await Promise.allSettled([
          apiRequest<OverviewData>('/api/v1/admin/overview', adminKey),
          apiRequest<{ deliveries: Delivery[]; summary: DeliverySummary }>('/api/v1/admin/webhook-deliveries?limit=6', adminKey),
        ]);
        const rejected = [summaryResult, deliveriesResult].filter(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        const authFailure = rejected.find(({ reason }) => {
          const status = reason instanceof Error ? (reason as Error & { status?: number }).status : undefined;
          return status === 401 || status === 403;
        });
        if (authFailure) throw authFailure.reason;
        if (summaryResult.status === 'fulfilled') setOverview(summaryResult.value);
        if (deliveriesResult.status === 'fulfilled') {
          setDeliveries(deliveriesResult.value.deliveries);
          setDeliverySummary(deliveriesResult.value.summary);
        }
        if (rejected.length > 0) throw rejected[0]?.reason;
      } else if (activeModule === 'mutations') {
        const params = new URLSearchParams({ limit: '100' });
        if (paymentApplicationFilter) params.set('app_id', paymentApplicationFilter);
        const [result, applicationsResult] = await Promise.all([
          apiRequest<{ payments: PaymentRecord[] }>(`/api/v1/admin/payments?${params.toString()}`, adminKey),
          apiRequest<{ applications: Application[] }>('/api/v1/admin/applications?limit=100', adminKey),
        ]);
        setPayments(result.payments);
        setApplications(applicationsResult.applications);
      } else if (activeModule === 'apps' || activeModule === 'application') {
        const result = await apiRequest<{ applications: Application[] }>('/api/v1/admin/applications?limit=100', adminKey);
        setApplications(result.applications);
        setSelectedApplicationId((current) => current && result.applications.some((application) => application.id === current)
          ? current
          : result.applications[0]?.id ?? '');
      } else if (activeModule === 'connector') {
        const result = await apiRequest<ConnectorData>('/api/v1/admin/providers/trakteer', adminKey);
        setConnector(result.connector);
        if (result.connector.display_name) setConnectorName(result.connector.display_name);
        setCreatorUserId(result.connector.creator_user_id ?? '');
      } else if (activeModule === 'webhooks') {
        const params = new URLSearchParams({ limit: '100' });
        if (deliveryFilter) params.set('status', deliveryFilter);
        if (deliveryApplicationFilter) params.set('app_id', deliveryApplicationFilter);
        const [result, applicationsResult] = await Promise.all([
          apiRequest<{ deliveries: Delivery[]; summary: DeliverySummary }>(`/api/v1/admin/webhook-deliveries?${params.toString()}`, adminKey),
          apiRequest<{ applications: Application[] }>('/api/v1/admin/applications?limit=100', adminKey),
        ]);
        setDeliveries(result.deliveries);
        setDeliverySummary(result.summary);
        setApplications(applicationsResult.applications);
      } else if (activeModule === 'audit') {
        const [eventsResult, auditResult] = await Promise.all([
          apiRequest<{ payment_events: PaymentEvent[] }>('/api/v1/admin/payment-events?limit=100', adminKey),
          apiRequest<{ audit_logs: AuditLog[] }>('/api/v1/admin/audit-logs?limit=100', adminKey),
        ]);
        setPaymentEvents(eventsResult.payment_events);
        setAuditLogs(auditResult.audit_logs);
      } else if (activeModule === 'settings') {
        const result = await apiRequest<SettingsData>('/api/v1/admin/settings', adminKey);
        setSettings(result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tidak dapat memuat data.');
      const status = err instanceof Error ? (err as Error & { status?: number }).status : undefined;
      if (status === 401 || status === 403) {
        void apiRequest<{ authenticated: boolean }>('/api/v1/admin/session', '', { method: 'DELETE' }).catch(() => undefined);
        setConnected(false);
        setAdminKey('');
      }
    } finally {
      setLoading(false);
    }
  }, [activeModule, adminKey, connected, deliveryApplicationFilter, deliveryFilter, paymentApplicationFilter]);

  useEffect(() => {
    void loadModule();
  }, [loadModule]);

  useEffect(() => {
    let mounted = true;
    void apiRequest<{ authenticated: boolean }>('/api/v1/admin/session')
      .then((session) => { if (mounted && session.authenticated) setConnected(true); })
      .catch(() => { /* A missing/expired cookie simply leaves the dashboard disconnected. */ });
    return () => { mounted = false; };
  }, []);

  useEffect(() => savePreference('active-module', activeModule), [activeModule]);
  useEffect(() => savePreference('payment-status-filter', paymentStatusFilter), [paymentStatusFilter]);
  useEffect(() => savePreference('payment-application-filter', paymentApplicationFilter.slice(0, 180)), [paymentApplicationFilter]);
  useEffect(() => savePreference('delivery-status-filter', deliveryFilter), [deliveryFilter]);
  useEffect(() => savePreference('delivery-application-filter', deliveryApplicationFilter.slice(0, 180)), [deliveryApplicationFilter]);
  useEffect(() => savePreference('application-search', applicationSearch.slice(0, 200)), [applicationSearch]);
  useEffect(() => savePreference('selected-application-id', selectedApplicationId), [selectedApplicationId]);

  useEffect(() => {
    const updateConnectionStatus = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateConnectionStatus);
    window.addEventListener('offline', updateConnectionStatus);
    return () => {
      window.removeEventListener('online', updateConnectionStatus);
      window.removeEventListener('offline', updateConnectionStatus);
    };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = window.setTimeout(() => setNotice(''), 3600);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [drawerOpen]);

  useEffect(() => {
    if (!selectedApplication) {
      setSandboxWebhookUrl('');
      setApplicationDraft({
        prefix: '', name: '', description: '', website_url: '', webhook_url: '', status: 'ACTIVE',
        trakteer_settings_enabled: false,
        trakteer_is_anonym: true,
        trakteer_is_private: true,
        trakteer_is_showing_email: false,
        trakteer_support_message_enabled: false,
        trakteer_support_message_template: '',
        trakteer_random_name_enabled: false,
        trakteer_random_message_enabled: false,
      });
      return;
    }
    setSandboxWebhookUrl(selectedApplication.sandbox_webhook_url ?? '');
    setApplicationDraft({
      prefix: selectedApplication.prefix ?? '',
      name: selectedApplication.name,
      description: selectedApplication.description ?? '',
      website_url: selectedApplication.website_url ?? '',
      webhook_url: selectedApplication.webhook_url ?? '',
      status: selectedApplication.status,
      trakteer_settings_enabled: selectedApplication.trakteer_settings_enabled ?? false,
      trakteer_is_anonym: selectedApplication.trakteer_is_anonym ?? true,
      trakteer_is_private: selectedApplication.trakteer_is_private ?? true,
      trakteer_is_showing_email: selectedApplication.trakteer_is_showing_email ?? false,
      trakteer_support_message_enabled: selectedApplication.trakteer_support_message_enabled ?? false,
      trakteer_support_message_template: selectedApplication.trakteer_support_message_template ?? '',
      trakteer_random_name_enabled: selectedApplication.trakteer_random_name_enabled ?? false,
      trakteer_random_message_enabled: selectedApplication.trakteer_random_message_enabled ?? false,
    });
  }, [
    selectedApplication?.id,
    selectedApplication?.prefix,
    selectedApplication?.name,
    selectedApplication?.description,
    selectedApplication?.website_url,
    selectedApplication?.webhook_url,
    selectedApplication?.sandbox_webhook_url,
    selectedApplication?.sandbox_enabled,
    selectedApplication?.status,
    selectedApplication?.trakteer_settings_enabled,
    selectedApplication?.trakteer_is_anonym,
    selectedApplication?.trakteer_is_private,
    selectedApplication?.trakteer_is_showing_email,
    selectedApplication?.trakteer_support_message_enabled,
    selectedApplication?.trakteer_support_message_template,
    selectedApplication?.trakteer_random_name_enabled,
    selectedApplication?.trakteer_random_message_enabled,
  ]);

  const connect = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!adminKey.trim()) return;
    setConnecting(true);
    setError('');
    try {
      const submittedKey = adminKey.trim();
      await apiRequest<{ authenticated: boolean; expires_at: string }>('/api/v1/admin/session', submittedKey, { method: 'POST' });
      const result = await apiRequest<OverviewData>('/api/v1/admin/overview');
      setAdminKey('');
      setOverview(result);
      setConnected(true);
      setNotice('Terhubung. Kunci admin dihapus dari memori; sesi HttpOnly berlaku hingga 8 jam.');
    } catch (err) {
      setConnected(false);
      setAdminKey('');
      setError(err instanceof Error ? err.message : 'Autentikasi admin gagal.');
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = () => {
    void apiRequest<{ authenticated: boolean }>('/api/v1/admin/session', adminKey, { method: 'DELETE' }).catch(() => undefined);
    setConnected(false);
    setAdminKey('');
    setOverview(null);
    setConnector(null);
    setDeliveries([]);
    setDeliverySummary(null);
    setAuditLogs([]);
    setPaymentEvents([]);
    setSettings(null);
    setPayments([]);
    setApplications([]);
    setSelectedApplicationId('');
    setCreatedCredentials(null);
    setNotice('Cookie sesi dihapus dari browser dan data operasional dibersihkan dari memori tab.');
  };

  const openModule = (id: ModuleId) => {
    setActiveModule(id);
    setDrawerOpen(false);
    setError('');
  };

  const createApplication = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newAppName.trim()) {
      setError('Masukkan nama aplikasi.');
      return;
    }
    setSavingApplication(true);
    setError('');
    try {
      const result = await apiRequest<{
        application: {
          id: string;
          slug: string;
          prefix: string;
          name: string;
          description: string | null;
          website_url: string | null;
          webhook_url: string | null;
          webhook_secret_fingerprint: string | null;
          webhook_secret_pending_fingerprint: string | null;
          webhook_secret_rotation_pending: boolean;
          webhook_secret_pending_created_at: string | null;
          webhook_secret_pending_last_tested_at: string | null;
          webhook_secret_pending_verified_at: string | null;
          webhook_secret_pending_last_test_http_status: number | null;
          webhook_secret_pending_last_test_latency_ms: number | null;
          webhook_secret_pending_last_test_error: string | null;
          api_key_rotation_pending: boolean;
          status: AppStatus;
          trakteer_settings_enabled: boolean;
          trakteer_is_anonym: boolean;
          trakteer_is_private: boolean;
          trakteer_is_showing_email: boolean;
          trakteer_support_message_enabled: boolean;
          trakteer_support_message_template: string;
          trakteer_random_name_enabled: boolean;
          trakteer_random_message_enabled: boolean;
          sandbox_enabled: boolean;
          sandbox_application_id: string | null;
          sandbox_webhook_url: string | null;
          sandbox_webhook_verification_status: 'UNVERIFIED';
          sandbox_webhook_last_tested_at: null;
          sandbox_webhook_verified_at: null;
          sandbox_webhook_last_test_http_status: null;
          sandbox_webhook_last_test_latency_ms: null;
          sandbox_webhook_last_test_error: null;
          sandbox_active_credentials: number;
          sandbox_order_count: number;
          sandbox_payment_count: number;
          sandbox_delivery_count: number;
          webhook_verification_status: 'UNVERIFIED';
          webhook_last_tested_at: null;
          webhook_verified_at: null;
          webhook_last_test_http_status: null;
          webhook_last_test_latency_ms: null;
          webhook_last_test_error: null;
        };
        credentials: { api_key: string; webhook_secret: string; note: string };
      }>('/api/v1/admin/applications', adminKey, {
        method: 'POST',
        body: JSON.stringify({
          name: newAppName.trim(),
          slug: newAppSlug.trim() || undefined,
          prefix: newAppPrefix.trim().toUpperCase(),
          description: newAppDescription.trim() || undefined,
          website_url: newAppWebsiteUrl.trim() || null,
          webhook_url: newAppWebhookUrl.trim() || null,
        }),
      });
      const now = new Date().toISOString();
      const application: Application = {
        ...result.application,
        created_at: now,
        updated_at: now,
        active_credentials: 1,
        order_count: 0,
        payment_count: 0,
        delivery_count: 0,
      };
      setApplications((current) => [application, ...current.filter((item) => item.id !== application.id)]);
      setSelectedApplicationId(application.id);
      setCopied('');
      setCreatedCredentials({
        applicationId: application.id,
        applicationName: application.name,
        api_key_environment_variable: 'CGS_APP_API_KEY',
        api_key: result.credentials.api_key,
        webhook_secret: result.credentials.webhook_secret,
      });
      setNewAppName('');
      setNewAppSlug('');
      setNewAppPrefix('');
      setNewAppDescription('');
      setApplicationSearch('');
      setNewAppWebsiteUrl('');
      setNewAppWebhookUrl('');
      setCreateAppOpen(false);
      setNotice('Aplikasi dibuat. Simpan API key dan whSecret yang hanya ditampilkan sekali.');
      openModule('application');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat aplikasi.');
    } finally {
      setSavingApplication(false);
    }
  };

  const saveApplication = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedApplication) return;
    const webhookUrlChanged = applicationDraft.webhook_url.trim() !== (selectedApplication.webhook_url ?? '');
    setSavingApplication(true);
    setError('');
    try {
      const result = await apiRequest<{ application: Partial<Application> & Pick<Application, 'id' | 'name' | 'status'> }>(
        `/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}`,
        adminKey,
        {
          method: 'PUT',
          body: JSON.stringify({
            prefix: applicationDraft.prefix.trim().toUpperCase(),
            name: applicationDraft.name.trim(),
            description: applicationDraft.description.trim() || null,
            website_url: applicationDraft.website_url.trim() || null,
            webhook_url: applicationDraft.webhook_url.trim() || null,
            status: applicationDraft.status,
            trakteer_settings_enabled: applicationDraft.trakteer_settings_enabled,
            trakteer_is_anonym: applicationDraft.trakteer_is_anonym,
            trakteer_is_private: applicationDraft.trakteer_is_private,
            trakteer_is_showing_email: applicationDraft.trakteer_is_showing_email,
            trakteer_support_message_enabled: applicationDraft.trakteer_support_message_enabled,
            trakteer_support_message_template: applicationDraft.trakteer_support_message_template,
            trakteer_random_name_enabled: applicationDraft.trakteer_random_name_enabled,
            trakteer_random_message_enabled: applicationDraft.trakteer_random_message_enabled,
          }),
        },
      );
      const updated = { ...selectedApplication, ...result.application, updated_at: new Date().toISOString() } as Application;
      if (webhookUrlChanged) {
        Object.assign(updated, {
          webhook_secret_pending_last_tested_at: null,
          webhook_secret_pending_verified_at: null,
          webhook_secret_pending_last_test_http_status: null,
          webhook_secret_pending_last_test_latency_ms: null,
          webhook_secret_pending_last_test_error: null,
        });
      }
      setApplications((current) => current.map((item) => item.id === updated.id ? updated : item));
      setNotice(`${updated.name} berhasil diperbarui.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan aplikasi.');
    } finally {
      setSavingApplication(false);
    }
  };

  const confirmCredentialRevealReplacement = (): boolean => {
    if (!createdCredentials) return true;
    return window.confirm(`Masih ada kredensial sekali tampil untuk ${createdCredentials.applicationName}. Salin dan simpan nilai yang dibutuhkan sebelum menerbitkan kredensial lain; tindakan lanjut akan mengganti tampilan ini dan nilainya tidak dapat diminta ulang. Lanjutkan?`);
  };

  const issueSandboxCredentials = async () => {
    if (!selectedApplication || !confirmCredentialRevealReplacement()) return;
    if (selectedApplication.sandbox_enabled && !window.confirm('Terbitkan kredensial uji baru? Semua API key sandbox lama akan langsung dicabut. Kredensial live tidak akan berubah.')) return;
    setIssuingSandboxCredentials(true);
    setError('');
    try {
      const result = await apiRequest<{
        sandbox_application: { id: string; name: string; prefix: string; status: AppStatus; webhook_url: string | null };
        credentials: { api_key: string; webhook_secret: string };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/sandbox`, adminKey, { method: 'POST' });
      setApplications((current) => current.map((application) => application.id === selectedApplication.id
        ? {
          ...application,
          sandbox_enabled: true,
          sandbox_application_id: result.sandbox_application.id,
          sandbox_webhook_url: result.sandbox_application.webhook_url,
          sandbox_webhook_verification_status: 'UNVERIFIED',
          sandbox_webhook_last_tested_at: null,
          sandbox_webhook_verified_at: null,
          sandbox_webhook_last_test_http_status: null,
          sandbox_webhook_last_test_latency_ms: null,
          sandbox_webhook_last_test_error: null,
          sandbox_active_credentials: 1,
        }
        : application));
      setSandboxWebhookUrl(result.sandbox_application.webhook_url ?? '');
      setCreatedCredentials({
        applicationId: selectedApplication.id,
        applicationName: selectedApplication.name,
        title: 'Simpan kredensial sandbox (uji) ini',
        api_key_environment_variable: 'CGS_TEST_APP_API_KEY',
        webhook_secret_environment_variable: 'CGS_TEST_WH_SECRET',
        sandbox: true,
        api_key: result.credentials.api_key,
        webhook_secret: result.credentials.webhook_secret,
      });
      setNotice('Mode uji siap. Kredensial live aplikasi tidak berubah.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mode uji tidak dapat diaktifkan.');
    } finally {
      setIssuingSandboxCredentials(false);
    }
  };

  const saveSandboxWebhook = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedApplication || !selectedApplication.sandbox_enabled) return;
    setSavingSandboxWebhook(true);
    setError('');
    try {
      const result = await apiRequest<{
        sandbox_application: {
          id: string;
          webhook_url: string | null;
          webhook_verification_status: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
          webhook_last_tested_at: string | null;
          webhook_verified_at: string | null;
          webhook_last_test_http_status: number | null;
          webhook_last_test_latency_ms: number | null;
          webhook_last_test_error: string | null;
        };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/sandbox`, adminKey, {
        method: 'PUT',
        body: JSON.stringify({ webhook_url: sandboxWebhookUrl.trim() || null }),
      });
      const sandbox = result.sandbox_application;
      setApplications((current) => current.map((application) => application.id === selectedApplication.id
        ? {
          ...application,
          sandbox_webhook_url: sandbox.webhook_url,
          sandbox_webhook_verification_status: sandbox.webhook_verification_status,
          sandbox_webhook_last_tested_at: sandbox.webhook_last_tested_at,
          sandbox_webhook_verified_at: sandbox.webhook_verified_at,
          sandbox_webhook_last_test_http_status: sandbox.webhook_last_test_http_status,
          sandbox_webhook_last_test_latency_ms: sandbox.webhook_last_test_latency_ms,
          sandbox_webhook_last_test_error: sandbox.webhook_last_test_error,
        }
        : application));
      setSandboxWebhookUrl(sandbox.webhook_url ?? '');
      setNotice(sandbox.webhook_url ? 'URL webhook sandbox disimpan.' : 'URL dikosongkan; sandbox tidak akan mengirim callback.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'URL webhook sandbox gagal disimpan.');
    } finally {
      setSavingSandboxWebhook(false);
    }
  };

  const verifySandboxWebhook = async () => {
    if (!selectedApplication?.sandbox_application_id || !sandboxWebhookUrl.trim()) return;
    setCheckingSandboxWebhook(true);
    setError('');
    try {
      const result = await apiRequest<{
        verification: { status: 'VERIFIED' | 'FAILED'; tested_at: string; verified_at: string | null; http_status: number | null; latency_ms: number; error: string | null };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.sandbox_application_id)}/webhook-verification`, adminKey, { method: 'POST' });
      const refreshed = await apiRequest<{ applications: Application[] }>('/api/v1/admin/applications?limit=100', adminKey);
      setApplications(refreshed.applications);
      setNotice(result.verification.status === 'VERIFIED' ? 'Callback sandbox berhasil diuji.' : 'Tes callback sandbox gagal. Periksa URL dan secret test.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes callback sandbox gagal dijalankan.');
    } finally {
      setCheckingSandboxWebhook(false);
    }
  };

  const refreshSelectedApplicationStatus = async () => {
    if (!selectedApplication) return;
    setRefreshingAppStatus(true);
    setError('');
    try {
      const result = await apiRequest<{ applications: Application[] }>('/api/v1/admin/applications?limit=100', adminKey);
      setApplications(result.applications);
      setNotice('Status aplikasi dimuat ulang dari server.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status aplikasi tidak dapat dimuat ulang.');
    } finally {
      setRefreshingAppStatus(false);
    }
  };

  const rotateSelectedApiKey = async () => {
    if (!selectedApplication) return;
    if (!confirmCredentialRevealReplacement()) return;
    if (selectedApplication.api_key_rotation_pending &&
        !window.confirm('Terbitkan key pengganti lain? Key pengganti yang belum dikonfirmasi akan dicabut; semua key lama yang sedang digunakan tetap aktif.')) return;
    setRotatingApiKey(true);
    setError('');
    try {
      const result = await apiRequest<{
        credentials: { api_key: string };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/api-key-rotation`, adminKey, {
        method: 'POST',
      });
      setCopied('');
      setCreatedCredentials({
        applicationId: selectedApplication.id,
        applicationName: selectedApplication.name,
        title: 'API key pengganti',
        api_key_environment_variable: 'CGS_APP_API_KEY_NEXT',
        api_key: result.credentials.api_key,
      });
      setApplications((current) => current.map((application) => application.id === selectedApplication.id
        ? {
          ...application,
          active_credentials: application.active_credentials + (application.api_key_rotation_pending ? 0 : 1),
          api_key_rotation_pending: true,
        }
        : application));
      setNotice('API key pengganti dibuat. Pasang dan uji di backend pelanggan, lalu panggil endpoint konfirmasi dengan key baru; key lama tetap aktif sampai saat itu.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerbitkan API key pengganti.');
    } finally {
      setRotatingApiKey(false);
    }
  };

  const rotateSelectedWebhookSecret = async () => {
    if (!selectedApplication) return;
    if (!confirmCredentialRevealReplacement()) return;
    if (selectedApplication.webhook_secret_rotation_pending &&
        !window.confirm('Terbitkan kandidat whSecret baru? Kandidat yang belum dikonfirmasi akan diganti; whSecret aktif lama tetap dipakai.')) return;
    setRotatingWebhookSecret(true);
    setError('');
    try {
      const result = await apiRequest<{
        rotation: { fingerprint: string };
        credentials: { webhook_secret: string };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/webhook-secret-rotation`, adminKey, {
        method: 'POST',
      });
      const now = new Date().toISOString();
      setCopied('');
      setCreatedCredentials({
        applicationId: selectedApplication.id,
        applicationName: selectedApplication.name,
        title: 'whSecret pengganti',
        webhook_secret: result.credentials.webhook_secret,
      });
      setApplications((current) => current.map((application) => application.id === selectedApplication.id
        ? {
          ...application,
          webhook_secret_rotation_pending: true,
          webhook_secret_pending_fingerprint: result.rotation.fingerprint,
          webhook_secret_pending_created_at: now,
          webhook_secret_pending_last_tested_at: null,
          webhook_secret_pending_verified_at: null,
          webhook_secret_pending_last_test_http_status: null,
          webhook_secret_pending_last_test_latency_ms: null,
          webhook_secret_pending_last_test_error: null,
        }
        : application));
      setNotice('whSecret pengganti dibuat. Pasang sebagai CGS_WH_SECRET_NEXT, aktifkan verifikasi dengan kedua secret, jalankan tes kandidat, lalu konfirmasi. Relay tetap memakai secret lama sampai konfirmasi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerbitkan whSecret pengganti.');
    } finally {
      setRotatingWebhookSecret(false);
    }
  };

  const confirmSelectedWebhookSecretRotation = async () => {
    if (!selectedApplication || !selectedApplication.webhook_secret_pending_verified_at) return;
    if (!window.confirm('Tes kandidat berhasil. Pastikan backend pelanggan menerima secret lama dan baru, lalu konfirmasi agar relay berikutnya memakai whSecret baru.')) return;
    setConfirmingWebhookSecretRotation(true);
    setError('');
    try {
      const result = await apiRequest<{
        webhook_secret_rotation: { status: 'CONFIRMED'; fingerprint: string };
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/webhook-secret-rotation/confirm`, adminKey, {
        method: 'POST',
      });
      setApplications((current) => current.map((application) => application.id === selectedApplication.id
        ? {
          ...application,
          webhook_secret_fingerprint: result.webhook_secret_rotation.fingerprint,
          webhook_secret_rotation_pending: false,
          webhook_secret_pending_fingerprint: null,
          webhook_secret_pending_created_at: null,
          webhook_secret_pending_last_tested_at: null,
          webhook_secret_pending_verified_at: null,
          webhook_secret_pending_last_test_http_status: null,
          webhook_secret_pending_last_test_latency_ms: null,
          webhook_secret_pending_last_test_error: null,
          webhook_verification_status: 'VERIFIED',
          webhook_last_tested_at: application.webhook_secret_pending_last_tested_at,
          webhook_verified_at: application.webhook_secret_pending_verified_at,
        }
        : application));
      setCreatedCredentials((current) => current?.applicationId === selectedApplication.id && current.webhook_secret
        ? null
        : current);
      setNotice('whSecret pengganti kini aktif. Pindahkan nilainya ke CGS_WH_SECRET, simpan yang lama sementara sebagai CGS_WH_SECRET_PREVIOUS untuk request in-flight, lalu hapus PREVIOUS setelah delivery stabil.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengonfirmasi whSecret pengganti.');
    } finally {
      setConfirmingWebhookSecretRotation(false);
    }
  };

  const verifySelectedWebhook = async (candidate: 'active' | 'rotation' = 'active') => {
    if (!selectedApplication) return;
    setCheckingWebhook(true);
    setError('');
    try {
      const result = await apiRequest<{
        application_id: string;
        webhook_url: string;
        credential_type: 'active_webhook_secret' | 'staged_webhook_secret';
        verification: {
          status: 'VERIFIED' | 'FAILED';
          tested_at: string;
          verified_at: string | null;
          http_status: number | null;
          latency_ms: number;
          error: string | null;
        };
        receiver_message: string | null;
      }>(`/api/v1/admin/applications/${encodeURIComponent(selectedApplication.id)}/webhook-verification${candidate === 'rotation' ? '?candidate=rotation' : ''}`, adminKey, {
        method: 'POST',
      });
      const verification = result.verification;
      if (result.credential_type === 'staged_webhook_secret') {
        setApplications((current) => current.map((application) => application.id === result.application_id
          ? {
            ...application,
            webhook_secret_pending_last_tested_at: verification.tested_at,
            webhook_secret_pending_verified_at: verification.verified_at,
            webhook_secret_pending_last_test_http_status: verification.http_status,
            webhook_secret_pending_last_test_latency_ms: verification.latency_ms,
            webhook_secret_pending_last_test_error: verification.error,
          }
          : application));
      } else {
        setApplications((current) => current.map((application) => application.id === result.application_id
          ? {
            ...application,
            webhook_url: result.webhook_url,
            webhook_verification_status: verification.status,
            webhook_last_tested_at: verification.tested_at,
            webhook_verified_at: verification.verified_at,
            webhook_last_test_http_status: verification.http_status,
            webhook_last_test_latency_ms: verification.latency_ms,
            webhook_last_test_error: verification.error,
          }
          : application));
      }
      if (verification.status === 'VERIFIED') {
        setNotice(result.credential_type === 'staged_webhook_secret'
          ? 'Challenge berhasil memakai whSecret kandidat. Endpoint siap dikonfirmasi setelah backend menerima secret lama dan baru.'
          : result.receiver_message || 'Webhook test challenge berhasil. Endpoint terverifikasi.');
      } else if (result.credential_type === 'staged_webhook_secret') {
        setError(verification.error || 'Tes kandidat whSecret gagal. Secret lama tetap aktif; perbaiki konfigurasi lalu tes kembali.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes webhook tidak dapat dijalankan.');
    } finally {
      setCheckingWebhook(false);
    }
  };

  const deleteSelectedApplication = async () => {
    if (!selectedApplication) return;
    const application = selectedApplication;
    if (application.status !== 'SUSPENDED' || applicationHasHistory(application)) return;
    const confirmed = window.confirm(`Hapus aplikasi "${application.name}" secara permanen? Kredensial aplikasi juga akan dicabut.`);
    if (!confirmed) return;

    setDeletingApplication(true);
    setError('');
    setNotice('');
    try {
      await apiRequest<{ deleted: boolean }>(
        `/api/v1/admin/applications/${encodeURIComponent(application.id)}`,
        adminKey,
        { method: 'DELETE' },
      );
      setApplications((current) => current.filter((item) => item.id !== application.id));
      setSelectedApplicationId('');
      setCreatedCredentials((current) => current?.applicationId === application.id ? null : current);
      setNotice(`Aplikasi ${application.name} berhasil dihapus.`);
      openModule('apps');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus aplikasi.');
    } finally {
      setDeletingApplication(false);
    }
  };

  const saveConnector = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!creatorUserId.trim()) {
      setError('Masukkan Trakteer Creator user ID (bukan slug halaman).');
      return;
    }
    const nativeTokenAvailable = connector?.native_token_source === 'worker_secret' ||
      connector?.native_webhook_token_configured || Boolean(providerNativeToken.trim());
    if (!nativeTokenAvailable) {
      setError('Masukkan token Trakteer untuk fallback terenkripsi, atau konfigurasi Worker secret TRAKTEER_WEBHOOK_TOKEN.');
      return;
    }
    if (providerSecret.trim() && providerSecret.trim().length < 31) {
      setError('Secret HMAC adapter opsional harus memiliki minimal 31 karakter.');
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
          display_name: connectorName.trim() || 'Koneksi Trakteer utama',
          creator_user_id: creatorUserId.trim(),
          adapter_hmac_secret: providerSecret,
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
      setError(err instanceof Error ? err.message : 'Gagal menyimpan koneksi.');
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
      setNotice('Webhook dijadwalkan untuk dikirim ulang.');
      await loadModule();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ulang webhook.');
    } finally {
      setReplayingId('');
    }
  };

  const copy = async (label: string, value: string) => {
    let copiedToClipboard = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copiedToClipboard = true;
      }
    } catch {
      // Continue to the selection-based fallback for browsers with clipboard restrictions.
    }
    if (!copiedToClipboard) {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.append(textarea);
      textarea.select();
      try {
        copiedToClipboard = document.execCommand('copy');
      } catch {
        copiedToClipboard = false;
      } finally {
        textarea.remove();
      }
    }
    if (!copiedToClipboard) {
      setError('Clipboard tidak tersedia di browser ini.');
      return;
    }
    setCopied(label);
    window.setTimeout(() => setCopied(''), 1800);
  };

  const renderOverview = () => {
    const summary = overview?.summary;
    const stats = [
      { label: 'Pembayaran PAID', value: summary ? `${summary.payments_paid} / ${summary.payments_total}` : '—', meta: 'Webhook masuk terautentikasi dan tervalidasi', icon: CheckCircle2, tone: 'green' },
      { label: 'Nilai terverifikasi', value: summary ? formatCurrency(summary.paid_amount_idr) : '—', meta: 'Total nominal status PAID', icon: ArrowUpRight, tone: 'blue' },
      { label: 'Menunggu pembayaran', value: summary ? String(summary.payments_pending) : '—', meta: 'Menunggu konfirmasi pembayaran Trakteer', icon: Clock3, tone: 'amber' },
      { label: 'Webhook perlu perhatian', value: summary ? String(summary.deliveries_pending + summary.deliveries_dead) : '—', meta: `${summary?.deliveries_dead ?? 0} dead-letter`, icon: Activity, tone: 'rose' },
    ];
    return <>
      <section className="hero-panel">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-indicator" /> RINGKASAN PEMBAYARAN</div>
          <h2>Semua pembayaran,<br /><em>satu jalur tepercaya.</em></h2>
          <p>Dashboard memantau ketersediaan metode pembayaran umum. Checkout publik Support Developers memakai daftar terpisah dan saat ini hanya menerima QRIS yang ditampilkan langsung; status PAID tetap menunggu webhook terverifikasi.</p>
          <div className="hero-actions">
            <button className="button button--primary" onClick={() => openModule('webhooks')}><Webhook size={16} /> Pantau webhook</button>
            <button className="button button--ghost" onClick={() => openModule('tutorial')}><GraduationCap size={16} /> Panduan aplikasi</button>
            <button className="button button--ghost" onClick={() => openModule('docs')}><BookOpen size={16} /> Buka dokumentasi API</button>
            <a className="button button--ghost" href="/developers" target="_blank" rel="noopener noreferrer"><HeartHandshake size={16} /> Support Developers</a>
            <a className="button button--ghost" href="/report" target="_blank" rel="noopener noreferrer"><Bug size={16} /> Laporkan bug</a>
          </div>
        </div>
        <div className="hero-mark" aria-hidden="true"><div className="hero-ring hero-ring--one" /><div className="hero-ring hero-ring--two" /><div className="hero-orbit"><span /><i /><b /></div><div className="hero-core"><GitFork size={29} /></div><span className="orbit-caption orbit-caption--top">ZEVO PAY</span><span className="orbit-caption orbit-caption--bottom">EVENT TERVERIFIKASI</span></div>
      </section>
      <LivePaymentMethodsPanel />
      <div className="stat-grid">
        {stats.map(({ label, value, meta, icon: Icon, tone }) => <article className={`stat-card stat-card--${tone}`} key={label}>
          <div className="stat-top"><span>{label}</span><span className="stat-icon"><Icon size={17} /></span></div>
          <strong className="mono">{value}</strong><small>{meta}</small>
        </article>)}
      </div>
      <div className="content-grid content-grid--overview">
        <section className="panel panel--wide">
          <div className="panel-heading"><div><span className="eyebrow">WEBHOOK TERBARU</span><h3>Pemantauan webhook</h3></div><button className="text-button" onClick={() => openModule('webhooks')}>Lihat semua <ArrowUpRight size={14} /></button></div>
          {!connected ? <ConnectPrompt /> : deliveries.length === 0 ? <EmptyState title="Belum ada webhook" detail="Webhook akan muncul setelah pembayaran terverifikasi dan cocok dengan transaksi." /> : <DeliveryTable rows={deliveries.slice(0, 6)} onReplay={replayDelivery} replayingId={replayingId} onCopy={copy} copied={copied} compact />}
        </section>
        <section className="panel panel--side">
          <div className="panel-heading"><div><span className="eyebrow">STATUS KONEKSI</span><h3>Koneksi Trakteer</h3></div><Link2 size={18} className="icon-dim" /></div>
          <div className="connector-status"><span className={`status-light ${overview?.trakteer.checkout_ready ? 'status-light--on' : ''}`} /><div><strong>{overview?.trakteer.checkout_ready ? 'Checkout siap' : 'Belum lengkap'}</strong><small>{overview?.trakteer.display_name ?? 'Lengkapi Creator ID dan token webhook'}</small></div></div>
          <div className="mini-facts"><div><span>Endpoint webhook masuk</span><code>/api/v1/webhooks/trakteer</code></div><div><span>Database</span><code>D1 · bin-pay</code></div></div>
          <button className="button button--secondary button--full" onClick={() => openModule('connector')}>Konfigurasi koneksi <ArrowUpRight size={14} /></button>
        </section>
      </div>
      <div className="policy-note"><ShieldCheck size={17} /><span><strong>Arah webhook:</strong> ingress Trakteer memakai token statis <code>X-Webhook-Token</code> dan dapat menuntaskan <code>PAID</code> setelah idempotensi transaksi serta kecocokan referensi, nominal, dan IDR. Relay keluar ke aplikasi memakai HMAC per-app <code>X-CGS-Signature</code> dengan <code>whSecret</code> yang terpisah.</span></div>
    </>;
  };

  const renderConnector = () => <div className="content-grid content-grid--connector">
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">WEBHOOK MASUK</span><h3>Koneksi Trakteer</h3></div><span className={statusClass(connector?.configured ? 'ACTIVE' : 'PENDING')}>{connector?.configured ? 'AKTIF' : 'BELUM DIKONFIGURASI'}</span></div>
      <p className="panel-intro">Webhook masuk Trakteer memakai token statis <code>X-Webhook-Token</code>. Secret Worker diprioritaskan; token pada koneksi yang tersimpan terenkripsi menjadi cadangan.</p>
      {connector?.configured && <div className="connected-banner"><CheckCircle2 size={17} /><span>Webhook terpasang sebagai <strong>{connector.display_name}</strong><small>{connector.checkout_ready ? 'Checkout siap' : 'Isi Creator user ID untuk mengaktifkan pembuatan checkout'} · diperbarui {formatDate(connector.updated_at)}</small></span></div>}
      <form className="form-stack" onSubmit={saveConnector}>
        <label>Nama koneksi<input value={connectorName} onChange={(event) => setConnectorName(event.target.value)} maxLength={100} placeholder="Koneksi Trakteer utama" /></label>
        <label>Creator user ID<input value={creatorUserId} onChange={(event) => setCreatorUserId(event.target.value)} maxLength={100} placeholder="ID kreator Trakteer — bukan slug/URL" autoComplete="off" /></label>
        <label>HMAC secret adapter settlement (opsional)<small>Rekomendasi: gunakan HMAC Secret (HEX) 64 karakter, tempel apa adanya sebagai teks UTF-8—jangan decode HEX/Base64. Adapter harus memakai nilai yang sama persis. Bukan token Trakteer atau whSecret aplikasi.</small><input type="password" value={providerSecret} onChange={(event) => setProviderSecret(event.target.value)} minLength={31} maxLength={256} placeholder={connector?.hmac_secret_configured ? 'Kosongkan untuk mempertahankan secret saat ini' : 'Opsional · HMAC Secret (HEX) dari adapter'} autoComplete="new-password" /></label>
        <label>Token webhook Trakteer · <code>X-Webhook-Token</code> (cadangan)<small>Ini token bersama yang dipakai Trakteer pada header <code>X-Webhook-Token</code> saat mengirim webhook ke Zevo Pay. Nilainya harus sama dengan token di konfigurasi webhook Trakteer. Disimpan terenkripsi; Secret Worker <code>TRAKTEER_WEBHOOK_TOKEN</code> diprioritaskan.</small><input type="password" value={providerNativeToken} onChange={(event) => setProviderNativeToken(event.target.value)} maxLength={256} placeholder={connector?.native_webhook_token_configured ? 'Kosongkan untuk mempertahankan token saat ini' : connector?.native_token_source === 'worker_secret' ? 'Opsional selama Secret Worker tersedia' : 'Masukkan token yang sama dengan konfigurasi Trakteer'} autoComplete="new-password" /></label>
        <div className="form-hint"><LockKeyhole size={15} /><span>Token webhook masuk memvalidasi pembayaran. HMAC adapter bersifat opsional; webhook keluar memakai <code>X-CGS-Signature</code> dan <code>whSecret</code> per aplikasi.</span></div>
        <button className="button button--primary" type="submit" disabled={!connected || savingConnector}>{savingConnector ? <RefreshCw className="spin" size={15} /> : <Save size={15} />}{savingConnector ? 'Menyimpan…' : connector?.configured ? 'Simpan konfigurasi' : 'Simpan koneksi'}</button>
      </form>
    </section>
    <section className="panel panel--dark connector-auth-panel">
      <span className="eyebrow">AUTENTIKASI BERDASARKAN ARAH</span><h3>Kredensial per arah</h3>
      <p className="connector-auth-intro">Token webhook masuk dan secret webhook keluar berbeda. Jangan saling ditukar.</p>
      <div className="endpoint-card"><span>POST</span><code>{currentCgsOrigin()}/api/v1/webhooks/trakteer</code><button aria-label="Salin endpoint" onClick={() => void copy('endpoint', `${currentCgsOrigin()}/api/v1/webhooks/trakteer`)}>{copied === 'endpoint' ? <CheckCircle2 size={15} /> : <Copy size={15} />}</button></div>
      <ul className="check-list">
        <li><CheckCircle2 size={15} /><span><strong>Trakteer → Zevo Pay:</strong> token <code>X-Webhook-Token</code>; Worker secret utama, D1 fallback.</span></li>
        <li><CheckCircle2 size={15} /><span><strong>Validasi:</strong> pembayaran berstatus <code>PAID</code> hanya setelah event terverifikasi dan cocok.</span></li>
        <li><CheckCircle2 size={15} /><span><strong>Zevo Pay → aplikasi:</strong> HMAC <code>X-CGS-Signature</code> memakai <code>whSecret</code> per aplikasi.</span></li>
        <li><AlertTriangle size={15} /><span><strong>Adapter HMAC Trakteer:</strong> opsional; bukan pengganti token webhook masuk atau <code>whSecret</code>.</span></li>
      </ul>
    </section>
  </div>;

  const renderWebhooks = () => {
    const summary = deliverySummary ?? { total: 0, pending: 0, in_flight: 0, delivered: 0, dead: 0 };
    const selectedDeliveryApplication = applications.find((application) => application.id === deliveryApplicationFilter);
    const deliveryScope = selectedDeliveryApplication?.name ?? (deliveryApplicationFilter ? 'aplikasi yang dipilih' : 'semua aplikasi');
    const emptyDetail = summary.total > 0
      ? `Ada ${summary.total} pengiriman webhook untuk ${deliveryScope}, tetapi tidak ada yang cocok dengan status ini. Ubah filter aplikasi atau status.`
      : selectedDeliveryApplication && !selectedDeliveryApplication.webhook_url
        ? `${selectedDeliveryApplication.name} tidak memiliki URL webhook keluar, jadi tidak ada pengiriman eksternal. Pengiriman hanya dibuat setelah pembayaran berstatus PAID terverifikasi.`
        : 'Webhook keluar dibuat setelah pembayaran berstatus PAID terverifikasi dan aplikasi memiliki URL webhook. Pembayaran Support Developers memang tidak mengirim webhook keluar.';
    return <section className="panel panel--delivery-monitor">
      <div className="panel-heading panel-heading--wrap">
        <div><span className="eyebrow">PENGIRIMAN WEBHOOK KELUAR</span><h3>Pemantauan webhook</h3></div>
        <div className="table-actions delivery-filters">
          <label className="select-wrap delivery-filter-select"><span>Aplikasi</span><select value={deliveryApplicationFilter} onChange={(event) => setDeliveryApplicationFilter(event.target.value)}><option value="">Semua aplikasi</option>{applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}</select><ChevronDown size={14} /></label>
          <label className="select-wrap delivery-filter-select"><span>Status</span><select value={deliveryFilter} onChange={(event) => setDeliveryFilter(event.target.value)}><option value="">Semua status</option><option value="PENDING">Menunggu</option><option value="IN_FLIGHT">Sedang dikirim</option><option value="DELIVERED">Terkirim</option><option value="DEAD">Gagal permanen</option></select><ChevronDown size={14} /></label>
          <button className="button button--secondary delivery-refresh" type="button" disabled={loading || !connected} onClick={() => void loadModule()} aria-label="Muat ulang webhook" title="Muat ulang webhook"><RefreshCw size={15} className={loading ? 'spin' : ''} /><span>Muat ulang</span></button>
        </div>
      </div>
      <p className="panel-intro">Pilih ringkasan status untuk filter cepat, atau cari ID, URL, dan pesan error. Buka detail untuk menyalin data diagnosis; isi respons endpoint tidak disimpan.</p>
      {connected && <div className="delivery-summary-grid" role="group" aria-label="Filter cepat status webhook">
        <button type="button" className={`delivery-summary-card ${deliveryFilter === '' ? 'delivery-summary-card--active' : ''}`} aria-pressed={deliveryFilter === ''} onClick={() => setDeliveryFilter('')}><span>Total</span><strong>{summary.total}</strong></button>
        <button type="button" className={`delivery-summary-card ${deliveryFilter === 'PENDING' ? 'delivery-summary-card--active' : ''}`} aria-pressed={deliveryFilter === 'PENDING'} onClick={() => setDeliveryFilter('PENDING')}><span>Menunggu</span><strong>{summary.pending}</strong></button>
        <button type="button" className={`delivery-summary-card ${deliveryFilter === 'IN_FLIGHT' ? 'delivery-summary-card--active' : ''}`} aria-pressed={deliveryFilter === 'IN_FLIGHT'} onClick={() => setDeliveryFilter('IN_FLIGHT')}><span>Sedang dikirim</span><strong>{summary.in_flight}</strong></button>
        <button type="button" className={`delivery-summary-card ${deliveryFilter === 'DELIVERED' ? 'delivery-summary-card--active' : ''}`} aria-pressed={deliveryFilter === 'DELIVERED'} onClick={() => setDeliveryFilter('DELIVERED')}><span>Terkirim</span><strong>{summary.delivered}</strong></button>
        <button type="button" className={`delivery-summary-card ${deliveryFilter === 'DEAD' ? 'delivery-summary-card--active' : ''}`} aria-pressed={deliveryFilter === 'DEAD'} onClick={() => setDeliveryFilter('DEAD')}><span>Gagal permanen</span><strong>{summary.dead}</strong></button>
      </div>}
      {!connected ? <ConnectPrompt /> : loading ? <EmptyState title="Memuat pengiriman" detail="Mengambil antrean dan jumlah pengiriman dari database." /> : deliveries.length === 0 ? <EmptyState title={summary.total ? 'Tidak ada pengiriman pada filter ini' : 'Belum ada pengiriman keluar'} detail={emptyDetail} /> : <DeliveryTable rows={deliveries} onReplay={replayDelivery} replayingId={replayingId} onCopy={copy} copied={copied} />}
    </section>;
  };

  const renderMutations = () => <section className="panel">
    <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">RIWAYAT TRANSAKSI / IDR</span><h3>Riwayat transaksi</h3></div><div className="table-actions"><label className="select-wrap"><span>Aplikasi</span><select value={paymentApplicationFilter} onChange={(event) => setPaymentApplicationFilter(event.target.value)}><option value="">Semua aplikasi</option>{applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}</select><ChevronDown size={14} /></label><label className="select-wrap"><span>Status</span><select value={paymentStatusFilter} onChange={(event) => setPaymentStatusFilter(event.target.value)}><option value="">Semua</option><option value="PAID">Berhasil</option><option value="PENDING">Menunggu</option><option value="EXPIRED">Kedaluwarsa</option><option value="CANCELLED">Dibatalkan</option><option value="FAILED">Gagal</option></select><ChevronDown size={14} /></label><button className="button button--icon" disabled={loading || !connected} onClick={() => void loadModule()} aria-label="Muat ulang transaksi"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div></div>
    <p className="panel-intro">Halaman ini menampilkan pembayaran yang tercatat di sistem. Status <code>PAID</code> hanya berubah setelah webhook terautentikasi, pemeriksaan idempotensi transaksi, serta kecocokan referensi, nominal, dan mata uang; data dari browser tidak dapat mengubah status.</p>
    {!connected ? <ConnectPrompt /> : filteredPayments.length === 0 ? <EmptyState title={payments.length ? 'Tidak ada transaksi pada filter ini' : 'Belum ada transaksi'} detail={payments.length ? 'Pilih status lain untuk melihat transaksi.' : paymentApplicationFilter ? `Belum ada transaksi untuk aplikasi ${applications.find((application) => application.id === paymentApplicationFilter)?.name ?? 'terpilih'}.` : 'Pembayaran dari aplikasi yang terhubung akan tampil di sini setelah dibuat.'} /> : <div className="table-scroll"><table className="mutations-table"><thead><tr><th>Waktu</th><th>Referensi</th><th>Aplikasi</th><th>Nominal</th><th>Status</th><th>Referensi penyedia</th></tr></thead><tbody>{filteredPayments.map((payment) => <tr key={payment.id}>
      <td className="nowrap">{formatDate(payment.created_at)}{payment.paid_at && <small className="table-subline">Lunas · {formatDate(payment.paid_at)}</small>}</td>
      <td><strong>{payment.reference_code}</strong><small className="table-subline">{payment.external_reference || payment.id}</small></td>
      <td><strong>{payment.app_name}</strong><small className="table-subline mono">/{payment.app_slug}</small></td>
      <td className="mono">{formatCurrency(payment.amount)}{payment.requested_amount !== null && payment.requested_amount !== undefined && payment.requested_amount !== payment.amount && <small className="table-subline">Diminta · {formatCurrency(payment.requested_amount)}</small>}<small className="table-subline">{payment.currency}</small></td>
      <td><span className={statusClass(payment.status)}>{payment.status}</span></td>
      <td><code>{payment.provider_reference || '—'}</code></td>
    </tr>)}</tbody></table></div>}
  </section>;

  const renderAppDirectory = () => <section className="panel app-directory-page">
    <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">APLIKASI TERDAFTAR</span><h3>Daftar aplikasi</h3></div><div className="tutorial-header-actions"><button className="button button--ghost" type="button" onClick={() => openModule('tutorial')}><GraduationCap size={15} /> Panduan</button><button className="button button--primary" onClick={() => setCreateAppOpen((open) => !open)} disabled={!connected}><Plus size={16} />{createAppOpen ? 'Tutup formulir' : 'Tambah aplikasi'}</button></div></div>
    <p className="panel-intro">Daftar aplikasi yang terhubung ke hub. Kredensial baru ditampilkan satu kali dan hanya boleh disimpan di backend aplikasi.</p>
    {createAppOpen && <form className="app-create-form" onSubmit={createApplication}>
      <div className="app-create-heading"><div><span className="eyebrow">APLIKASI BARU</span><h4>Daftarkan aplikasi</h4></div><button type="button" className="button button--icon" aria-label="Tutup formulir aplikasi" onClick={() => setCreateAppOpen(false)}><X size={16} /></button></div>
      <div className="app-create-grid">
        <label>Nama aplikasi<input value={newAppName} onChange={(event) => setNewAppName(event.target.value)} maxLength={120} placeholder="Contoh: Quran Digital" required /></label>
        <label>Prefix korelasi<input value={newAppPrefix} onChange={(event) => setNewAppPrefix(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))} minLength={2} maxLength={5} pattern="[A-Z0-9]{2,5}" placeholder="QRN" autoComplete="off" required /></label>
        <label>Slug <small>Opsional; dibuat otomatis dari nama</small><input value={newAppSlug} onChange={(event) => setNewAppSlug(event.target.value)} maxLength={63} placeholder="quran-digital" autoComplete="off" /></label>
        <label>Situs publik untuk ikon checkout <small>Opsional; masukkan situs HTTPS. Ikon dicari otomatis; jika kosong/tidak tersedia, checkout memakai inisial aplikasi.</small><input value={newAppWebsiteUrl} onChange={(event) => setNewAppWebsiteUrl(event.target.value)} maxLength={2048} type="url" placeholder="https://app.example.com" autoComplete="url" /></label>
        <label>URL webhook keluar <small>HTTPS publik; wajib untuk relay status PAID</small><input value={newAppWebhookUrl} onChange={(event) => setNewAppWebhookUrl(event.target.value)} maxLength={2048} type="url" placeholder="https://app.example.com/webhooks/cgs" autoComplete="url" required /></label>
        <label>Deskripsi <small>Opsional</small><input value={newAppDescription} onChange={(event) => setNewAppDescription(event.target.value)} maxLength={255} placeholder="Aplikasi tujuan pembayaran" /></label>
      </div>
      <div className="form-hint"><ShieldCheck size={15} /><span>Server aplikasi menerima <code>X-CGS-Signature</code> dengan <code>whSecret</code>-nya sendiri. Jangan gunakan token ingress Trakteer <code>X-Webhook-Token</code> sebagai secret relay.</span></div>
      <button className="button button--primary" type="submit" disabled={!connected || savingApplication}>{savingApplication ? <RefreshCw className="spin" size={15} /> : <Plus size={15} />}{savingApplication ? 'Membuat…' : 'Buat aplikasi'}</button>
    </form>}
    {!connected ? <ConnectPrompt /> : <>
      <div className="directory-toolbar"><label className="app-search"><Search size={16} /><span className="sr-only">Cari aplikasi</span><input value={applicationSearch} onChange={(event) => setApplicationSearch(event.target.value)} maxLength={200} placeholder="Cari nama atau slug" /></label><span className="directory-count mono">{applications.length} APLIKASI</span></div>
      {filteredApplications.length === 0 ? <EmptyState title={applications.length ? 'Aplikasi tidak ditemukan' : 'Belum ada aplikasi'} detail={applications.length ? 'Coba kata kunci yang berbeda.' : 'Buat aplikasi pertama untuk mulai menerima transaksi dan mengirim webhook.'} /> : <div className="application-list application-list--full">{filteredApplications.map((application) => <button className="application-list-item" key={application.id} onClick={() => { setSelectedApplicationId(application.id); openModule('application'); }}>
        <span className="application-avatar">{application.name.trim().slice(0, 1).toUpperCase()}</span><span className="application-list-copy"><strong>{application.name}</strong><small className="mono">{application.prefix ? `[${application.prefix}] · ` : ''}/{application.slug}</small><small>{application.payment_count} pembayaran · {application.active_credentials} kredensial aktif</small></span><span className={statusClass(application.status)}>{application.status}</span><ArrowUpRight size={16} className="application-open-icon" />
      </button>)}</div>}
    </>}
  </section>;

  const renderApplication = () => <div className="application-workspace">
    <section className="panel application-directory-pane">
      <div className="panel-heading"><div><span className="eyebrow">DAFTAR APLIKASI</span><h3>Aplikasi</h3></div><button className="button button--icon" onClick={() => openModule('apps')} aria-label="Kelola daftar aplikasi"><ArrowUpRight size={15} /></button></div>
      <label className="app-search"><Search size={16} /><span className="sr-only">Cari aplikasi</span><input value={applicationSearch} onChange={(event) => setApplicationSearch(event.target.value)} maxLength={200} placeholder="Cari aplikasi" /></label>
      {!connected ? <ConnectPrompt /> : filteredApplications.length === 0 ? <EmptyState title="Belum ada aplikasi" detail="Tambahkan aplikasi melalui Daftar aplikasi." /> : <div className="application-list">{filteredApplications.map((application) => <button className={`application-list-item ${selectedApplication?.id === application.id ? 'application-list-item--active' : ''}`} key={application.id} onClick={() => setSelectedApplicationId(application.id)}>
        <span className="application-avatar">{application.name.trim().slice(0, 1).toUpperCase()}</span><span className="application-list-copy"><strong>{application.name}</strong><small className="mono">{application.prefix ? `[${application.prefix}] · ` : ''}/{application.slug}</small><small>{application.payment_count} pembayaran</small></span><span className={`status-light ${application.status === 'ACTIVE' ? 'status-light--on' : ''}`} />
      </button>)}</div>}
      <button className="button button--secondary button--full" onClick={() => openModule('apps')}><Server size={15} /> Buka daftar aplikasi</button>
    </section>
    <section className="panel application-viewport">
      {!connected ? <ConnectPrompt /> : !selectedApplication ? <EmptyState title="Pilih aplikasi" detail="Pilih aplikasi dari daftar atau buat aplikasi baru untuk membuka detail." /> : <>
        <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">DETAIL APLIKASI</span><div className="application-id-copy"><code>{selectedApplication.id}</code><button className="button button--icon" type="button" onClick={() => void copy(`application-id:${selectedApplication.id}`, selectedApplication.id)} aria-label="Salin ID aplikasi" title="Salin ID aplikasi">{copied === `application-id:${selectedApplication.id}` ? <CheckCircle2 size={13} /> : <Copy size={13} />}</button></div><h3>{selectedApplication.name}</h3></div><span className={statusClass(selectedApplication.status)}>{selectedApplication.status}</span></div>
        <p className="panel-intro">Detail dan konfigurasi webhook keluar untuk <code>/{selectedApplication.slug}</code>.</p>
        {createdCredentials?.applicationId === selectedApplication.id && <div className="credential-reveal">
          <div className="credential-reveal-heading"><div><span className="eyebrow">KREDENSIAL SEKALI TAMPIL</span><strong>{createdCredentials.title || `Simpan kredensial untuk ${createdCredentials.applicationName}`}</strong></div><button className="button button--icon" onClick={() => setCreatedCredentials(null)} aria-label="Tutup kredensial sekali tampil"><X size={15} /></button></div>
          <p>{createdCredentials.sandbox
            ? <>Kredensial uji ini hanya ditampilkan sekali. Simpan di backend pengembangan, bukan browser atau repository. API key <code>cgs_test_…</code> hanya membuat simulasi; tidak ada transaksi uang sungguhan. Secret di bawah hanya untuk verifikasi callback sandbox.</>
            : <>Nilai ini hanya berada sementara di memori tab dan tidak dapat ditampilkan ulang. Simpan di secret manager backend, bukan browser, repository, URL, atau chat. API key mengautentikasi backend ke API Zevo Pay; <code>whSecret</code> memverifikasi relay <code>X-CGS-Signature</code>. Keduanya berbeda dari token ingress Trakteer <code>X-Webhook-Token</code>.</>}</p>
          {createdCredentials.api_key && <>
            <div className="credential-row"><span><small>APP API KEY · {createdCredentials.api_key_environment_variable || 'CGS_APP_API_KEY'}</small><code>{createdCredentials.api_key}</code></span><button className="button button--secondary" onClick={() => void copy('new-app-api-key', createdCredentials.api_key!)}>{copied === 'new-app-api-key' ? <CheckCircle2 size={14} /> : <Copy size={14} />}{copied === 'new-app-api-key' ? 'Tersalin' : 'Salin'}</button></div>
            {createdCredentials.sandbox
              ? <p>Pasang sebagai <code>CGS_TEST_APP_API_KEY</code> di backend pengembangan. Gunakan base URL API yang sama seperti live; format request tidak berubah. Jangan gunakan key ini di production. Untuk kembali ke transaksi live, ganti konfigurasi server ke API key live aplikasi.</p>
              : <p>Pasang key baru di backend dan kirim sebagai <code>Authorization: Bearer &lt;key baru&gt;</code>. Setelah request uji sukses memakai key baru, panggil <code>POST /api/v1/credentials/confirm-rotation</code> dari backend dengan key yang sama. Baru setelah konfirmasi key lama dicabut. Jika tes gagal, jangan konfirmasi; key lama tetap dapat dipakai.</p>}
          </>}
          {createdCredentials.webhook_secret && <>
            <div className="credential-row"><span><small>{createdCredentials.sandbox ? 'SANDBOX WEBHOOK SECRET · ' : 'OUTGOING whSecret · '}{createdCredentials.webhook_secret_environment_variable || 'CGS_WH_SECRET_NEXT'}</small><code>{createdCredentials.webhook_secret}</code></span><button className="button button--secondary" onClick={() => void copy('new-app-whsecret', createdCredentials.webhook_secret!)}>{copied === 'new-app-whsecret' ? <CheckCircle2 size={14} /> : <Copy size={14} />}{copied === 'new-app-whsecret' ? 'Tersalin' : 'Salin'}</button></div>
            {createdCredentials.sandbox
              ? <p>Pasang sebagai <code>CGS_TEST_WH_SECRET</code> pada backend pengembangan untuk memverifikasi signature callback sandbox. Event pembayaran uji menyertakan <code>environment: "sandbox"</code>; jangan tandai order live sebagai lunas dari event tersebut.</p>
              : <p>Tambahkan sebagai <code>CGS_WH_SECRET_NEXT</code>; receiver harus mencoba verifikasi dengan secret aktif dan kandidat. Jalankan “Tes kandidat whSecret”; setelah lolos, konfirmasi di dashboard, jadikan nilai baru sebagai <code>CGS_WH_SECRET</code>, simpan nilai lama sementara sebagai <code>CGS_WH_SECRET_PREVIOUS</code>, lalu hapus PREVIOUS setelah delivery stabil.</p>}
          </>}
        </div>}
        <div className="application-metrics"><div><small>PEMBAYARAN LIVE</small><strong className="mono">{selectedApplication.payment_count}</strong></div><div><small>KREDENSIAL AKTIF</small><strong className="mono">{selectedApplication.active_credentials}</strong></div><div><small>DIBUAT</small><strong>{formatDate(selectedApplication.created_at)}</strong></div></div>
        <section className="sandbox-card" aria-labelledby="sandbox-title">
          <div className="sandbox-card-heading">
            <div><span className="eyebrow">PENGEMBANGAN TANPA UANG SUNGGUHAN</span><strong id="sandbox-title">Mode uji (Sandbox)</strong></div>
            <span className={statusClass(selectedApplication.sandbox_enabled ? 'ACTIVE' : 'PENDING')}>{selectedApplication.sandbox_enabled ? 'SIAP DIGUNAKAN' : 'BELUM DIAKTIFKAN'}</span>
          </div>
          <p>Gunakan kredensial uji untuk membuat pembayaran simulasi. Alur ini tidak menghubungi Trakteer atau gateway dan tidak mengubah transaksi live aplikasi.</p>
          {selectedApplication.sandbox_enabled && <>
            <div className="sandbox-safe-note"><ShieldCheck size={16} /><span><strong>Transaksi uji saja.</strong> Di checkout, pilih hasil simulasi seperti berhasil atau gagal. Data sandbox tersimpan terpisah dari pembayaran live.</span></div>
            <div className="sandbox-metrics"><span><small>PEMBAYARAN UJI</small><strong>{selectedApplication.sandbox_payment_count}</strong></span><span><small>CALLBACK UJI</small><strong>{selectedApplication.sandbox_delivery_count}</strong></span></div>
            <form className="sandbox-webhook-form" onSubmit={saveSandboxWebhook}>
              <label>URL callback sandbox <small>Opsional · HTTPS publik · gunakan server staging/pengembangan, bukan endpoint live.</small>
                <input value={sandboxWebhookUrl} onChange={(event) => setSandboxWebhookUrl(event.target.value)} type="url" maxLength={2048} placeholder="https://staging.example.com/webhooks/cgs" />
              </label>
              <div className="sandbox-webhook-status">
                <span className={statusClass(selectedApplication.sandbox_webhook_verification_status)}>{selectedApplication.sandbox_webhook_verification_status === 'VERIFIED' ? 'CALLBACK TERVERIFIKASI' : selectedApplication.sandbox_webhook_verification_status === 'FAILED' ? 'TES CALLBACK GAGAL' : 'CALLBACK BELUM DITES'}</span>
                {selectedApplication.sandbox_webhook_last_tested_at && <small>HTTP {selectedApplication.sandbox_webhook_last_test_http_status ?? '—'} · {selectedApplication.sandbox_webhook_last_test_latency_ms ?? '—'} ms</small>}
              </div>
              {selectedApplication.sandbox_webhook_last_test_error && <p className="sandbox-webhook-error" role="alert">{selectedApplication.sandbox_webhook_last_test_error}</p>}
              <div className="sandbox-actions">
                <button className="button button--secondary" type="submit" disabled={!connected || savingSandboxWebhook || issuingSandboxCredentials || checkingSandboxWebhook}>{savingSandboxWebhook ? <RefreshCw size={14} className="spin" /> : <Save size={14} />}{savingSandboxWebhook ? 'Menyimpan…' : 'Simpan URL uji'}</button>
                <button className="button button--ghost" type="button" onClick={() => void verifySandboxWebhook()} disabled={!connected || !selectedApplication.sandbox_webhook_url || sandboxWebhookUrl.trim() !== selectedApplication.sandbox_webhook_url || savingSandboxWebhook || checkingSandboxWebhook || issuingSandboxCredentials}>{checkingSandboxWebhook ? <RefreshCw size={14} className="spin" /> : <Webhook size={14} />}{checkingSandboxWebhook ? 'Menguji…' : 'Tes callback'}</button>
              </div>
              {!selectedApplication.sandbox_webhook_url && <p className="sandbox-help">Tanpa URL callback, Anda tetap dapat mencoba checkout dan membaca status melalui API, tetapi webhook tidak dikirim. Untuk server lokal, gunakan tunnel HTTPS publik; alamat <code>localhost</code> tidak dapat dijangkau Zevo Pay.</p>}
            </form>
          </>}
          <div className="sandbox-actions sandbox-actions--footer">
            <button className="button button--primary" type="button" onClick={() => void issueSandboxCredentials()} disabled={!connected || issuingSandboxCredentials || savingApplication || deletingApplication || checkingWebhook || checkingSandboxWebhook}>
              {issuingSandboxCredentials ? <RefreshCw size={15} className="spin" /> : <KeyRound size={15} />}
              {issuingSandboxCredentials ? 'Menyiapkan…' : selectedApplication.sandbox_enabled ? 'Terbitkan ulang kredensial uji' : 'Aktifkan mode uji'}
            </button>
            {selectedApplication.sandbox_enabled && <small>Kredensial uji terpisah; penerbitan ulang mencabut API key uji lama. Kredensial live tidak berubah.</small>}
          </div>
        </section>
        <div className="credential-management-card">
          <div className="credential-management-heading"><div><span className="eyebrow">AUTENTIKASI APLIKASI LIVE</span><strong>API key backend</strong></div><span className={statusClass(selectedApplication.api_key_rotation_pending ? 'PENDING' : 'ACTIVE')}>{selectedApplication.api_key_rotation_pending ? 'ROTASI MENUNGGU KONFIRMASI' : 'AKTIF'}</span></div>
          <p>API key lama tidak dapat dibaca kembali. Terbitkan pengganti kapan saja, termasuk untuk aplikasi yang sudah memiliki pesanan, pembayaran <code>PENDING</code>, atau riwayat webhook keluar. Key lama tetap diterima sampai backend memakai key baru dan memanggil endpoint konfirmasi.</p>
          {selectedApplication.api_key_rotation_pending && <>
            <p className="credential-pending-note">Key pengganti sudah diterbitkan. Setelah backend menguji key tersebut, konfirmasi dari server pelanggan dengan <code>POST /api/v1/credentials/confirm-rotation</code>. Key lama tetap aktif hingga konfirmasi tersebut sukses.{selectedApplication.status === 'SUSPENDED' && <> Aplikasi suspended tetap menolak endpoint merchant lainnya sampai statusnya diaktifkan.</>}</p>
            <button className="button button--ghost" type="button" onClick={() => void refreshSelectedApplicationStatus()} disabled={refreshingAppStatus}><RefreshCw size={14} className={refreshingAppStatus ? 'spin' : ''} />{refreshingAppStatus ? 'Memuat status…' : 'Perbarui status rotasi'}</button>
          </>}
          <button className="button button--secondary" type="button" onClick={() => void rotateSelectedApiKey()} disabled={!connected || rotatingApiKey || rotatingWebhookSecret || confirmingWebhookSecretRotation || savingApplication || deletingApplication || checkingWebhook}>
            {rotatingApiKey ? <RefreshCw size={15} className="spin" /> : <KeyRound size={15} />}{rotatingApiKey ? 'Menerbitkan key…' : selectedApplication.api_key_rotation_pending ? 'Terbitkan ulang key pengganti' : 'Terbitkan API key pengganti'}
          </button>
        </div>
        <form className="form-stack application-edit-form" onSubmit={saveApplication}>
          <label>Prefix korelasi · 2–5 huruf/angka<input value={applicationDraft.prefix} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) }))} minLength={2} maxLength={5} pattern="[A-Z0-9]{2,5}" placeholder="QRN" required /></label>
          <label>Nama aplikasi<input value={applicationDraft.name} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, name: event.target.value }))} maxLength={120} required /></label>
          <label>Deskripsi<input value={applicationDraft.description} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, description: event.target.value }))} maxLength={255} placeholder="Deskripsi singkat" /></label>
          <label>Situs publik untuk ikon checkout <small>Opsional; ikon dicari otomatis dari situs HTTPS. Kosongkan untuk memakai inisial aplikasi.</small><input value={applicationDraft.website_url} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, website_url: event.target.value }))} maxLength={2048} type="url" placeholder="https://app.example.com" autoComplete="url" /></label>
          <label>Webhook URL LIVE<input value={applicationDraft.webhook_url} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, webhook_url: event.target.value }))} maxLength={2048} type="url" placeholder="https://app.example.com/webhooks/cgs" required /></label>
          <fieldset className="trakteer-settings-block">
            <legend>Pengaturan Trakteer per aplikasi</legend>
            <p className="trakteer-settings-intro">Default-nya mati agar perilaku aplikasi lama tidak berubah. Saat aktif, pilihan di bawah hanya berlaku untuk payment baru dari aplikasi ini.</p>
            <label className="trakteer-settings-toggle">
              <input
                type="checkbox"
                checked={applicationDraft.trakteer_settings_enabled}
                onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_settings_enabled: event.target.checked }))}
              />
              <span><strong>Gunakan pengaturan khusus aplikasi ini</strong><small>Jika mati, payload tetap memakai setelan lama: Zevo Pay, anonym/private aktif, email tidak ditampilkan, referensi `[KODE]`.</small></span>
            </label>
            <div className="trakteer-settings-grid">
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_is_anonym} disabled={!applicationDraft.trakteer_settings_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_is_anonym: event.target.checked }))} />
                <span><strong>Anonymous · <code>is_anonym</code></strong><small>Kirim nilai true/false ini ke Trakteer.</small></span>
              </label>
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_is_private} disabled={!applicationDraft.trakteer_settings_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_is_private: event.target.checked }))} />
                <span><strong>Private · <code>is_private</code></strong><small>Kirim nilai true/false ini ke Trakteer.</small></span>
              </label>
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_is_showing_email} disabled={!applicationDraft.trakteer_settings_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_is_showing_email: event.target.checked }))} />
                <span><strong>Tampilkan email · <code>is_showing_email</code></strong><small>Kirim nilai true/false ini ke Trakteer.</small></span>
              </label>
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_random_name_enabled} disabled={!applicationDraft.trakteer_settings_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_random_name_enabled: event.target.checked }))} />
                <span><strong>Nama donatur acak</strong><small>Pilih satu dari ratusan variasi untuk `display_name` per payment.</small></span>
              </label>
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_support_message_enabled} disabled={!applicationDraft.trakteer_settings_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_support_message_enabled: event.target.checked }))} />
                <span><strong>Aktifkan teks Support Message</strong><small>Default per aplikasi dapat diganti pada setiap payment API. Referensi sistem tetap dikirim saat switch ini mati.</small></span>
              </label>
              <label className="trakteer-settings-toggle">
                <input type="checkbox" checked={applicationDraft.trakteer_random_message_enabled} disabled={!applicationDraft.trakteer_settings_enabled || !applicationDraft.trakteer_support_message_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_random_message_enabled: event.target.checked }))} />
                <span><strong>Pesan dukungan acak</strong><small>Fallback opsional jika teks default kosong dan API tidak memberi override.</small></span>
              </label>
              <label className="trakteer-settings-message">
                Teks default Support Message <small>Maksimal 500 karakter; selalu diikuti identitas aplikasi dan kode referensi.</small>
                <textarea value={applicationDraft.trakteer_support_message_template} disabled={!applicationDraft.trakteer_settings_enabled || !applicationDraft.trakteer_support_message_enabled} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, trakteer_support_message_template: event.target.value }))} maxLength={500} rows={3} placeholder="Contoh: Terima kasih sudah mendukung pengembangan aplikasi ini." />
              </label>
            </div>
            <p className="trakteer-settings-note">Saat pengaturan khusus aktif, bentuk pesan berakhir dengan <code>Support: {applicationDraft.name.trim() || 'Nama aplikasi'} | {applicationDraft.prefix || 'PREFIX'}-A39C9B325E</code>. API mengirim teks per payment lewat <code>support_message</code>; jika tidak dikirim, dipakai teks default, lalu fallback acak hanya bila sakelarnya aktif. Pesan kosong eksplisit berarti footer referensi saja.</p>
          </fieldset>
          <div className={`webhook-verification webhook-verification--${visibleWebhookVerificationStatus.toLowerCase()}`}>
            <div className="webhook-verification-heading">
              <div>
                <span className="eyebrow">WEBHOOK KELUAR / UJI ENDPOINT</span>
                <strong>Verifikasi endpoint {selectedApplication.name}</strong>
              </div>
              <span className={statusClass(visibleWebhookVerificationStatus)}>
                {visibleWebhookVerificationStatus === 'VERIFIED' ? 'TERVERIFIKASI' : visibleWebhookVerificationStatus === 'FAILED' ? 'GAGAL' : 'BELUM DITES'}
              </span>
            </div>
            <p>Status ini terpisah dari <code>ACTIVE</code>/<code>SUSPENDED</code>. URL HTTPS yang valid belum berarti endpoint menerima callback Zevo Pay.</p>
            {!webhookUrlMatchesSaved
              ? <p className="webhook-verification-warning">URL yang diedit belum disimpan. Simpan perubahan untuk menghapus hasil verifikasi lama dan mengetes URL baru.</p>
              : visibleWebhookVerificationStatus === 'UNVERIFIED'
                ? <p className="webhook-verification-muted">Belum ada challenge test yang berhasil untuk URL tersimpan.</p>
                : null}
            {webhookUrlMatchesSaved && selectedApplication.webhook_last_tested_at && <div className="webhook-verification-meta">
              <span>Tes terakhir · {formatDate(selectedApplication.webhook_last_tested_at)}</span>
              <span>HTTP {selectedApplication.webhook_last_test_http_status ?? '—'} · {selectedApplication.webhook_last_test_latency_ms ?? '—'} ms</span>
            </div>}
            {webhookUrlMatchesSaved && selectedApplication.webhook_last_test_error && <p className="webhook-verification-error" role="alert">{selectedApplication.webhook_last_test_error}</p>}
            <div className="webhook-fingerprint-row">
              <div>
                <small>FINGERPRINT whSecret · UNTUK VERIFIKASI</small>
                <code>{selectedApplication.webhook_secret_fingerprint || 'Tidak tersedia'}</code>
              </div>
              {selectedApplication.webhook_secret_fingerprint && <button className="button button--secondary" type="button" onClick={() => void copy(`webhook-fingerprint:${selectedApplication.id}`, selectedApplication.webhook_secret_fingerprint!)}>
                {copied === `webhook-fingerprint:${selectedApplication.id}` ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                {copied === `webhook-fingerprint:${selectedApplication.id}` ? 'Tersalin' : 'Salin fingerprint'}
              </button>}
            </div>
            <p className="webhook-verification-muted">Fingerprint 8 karakter ini non-rahasia untuk membedakan konfigurasi secret. Cocokkan dengan fingerprint kandidat pada dashboard atau catatan secret manager. Fingerprint bukan whSecret dan tidak dapat dipakai untuk menandatangani webhook.</p>
            <div className="webhook-rotation-card">
              <div className="webhook-verification-heading"><div><span className="eyebrow">ROTASI whSecret AMAN</span><strong>Kredensial callback pengganti</strong></div><span className={statusClass(selectedApplication.webhook_secret_rotation_pending ? (selectedApplication.webhook_secret_pending_verified_at ? 'ACTIVE' : 'PENDING') : 'ACTIVE')}>{selectedApplication.webhook_secret_rotation_pending ? (selectedApplication.webhook_secret_pending_verified_at ? 'KANDIDAT TERVERIFIKASI' : 'MENUNGGU TES') : 'TIDAK ADA ROTASI'}</span></div>
              <p>whSecret adalah HMAC untuk callback Zevo Pay → backend Anda. Pasang kandidat di <code>CGS_WH_SECRET_NEXT</code> dan biarkan receiver menerima secret lama maupun baru. Zevo Pay tetap menandatangani relay dengan secret aktif lama sampai tes kandidat berhasil dan Anda mengonfirmasi.</p>
              {selectedApplication.webhook_secret_rotation_pending && <>
                <div className="webhook-fingerprint-row">
                  <div><small>FINGERPRINT KANDIDAT · NON-RAHASIA</small><code>{selectedApplication.webhook_secret_pending_fingerprint || 'Tidak tersedia'}</code></div>
                  {selectedApplication.webhook_secret_pending_fingerprint && <button className="button button--secondary" type="button" onClick={() => void copy(`pending-webhook-fingerprint:${selectedApplication.id}`, selectedApplication.webhook_secret_pending_fingerprint!)}>{copied === `pending-webhook-fingerprint:${selectedApplication.id}` ? <CheckCircle2 size={14} /> : <Copy size={14} />}{copied === `pending-webhook-fingerprint:${selectedApplication.id}` ? 'Tersalin' : 'Salin fingerprint'}</button>}
                </div>
                {selectedApplication.webhook_secret_pending_last_tested_at && <div className="webhook-verification-meta"><span>Tes kandidat · {formatDate(selectedApplication.webhook_secret_pending_last_tested_at)}</span><span>HTTP {selectedApplication.webhook_secret_pending_last_test_http_status ?? '—'} · {selectedApplication.webhook_secret_pending_last_test_latency_ms ?? '—'} ms</span><span>{selectedApplication.webhook_secret_pending_verified_at ? 'VERIFIED' : 'GAGAL'}</span></div>}
                {selectedApplication.webhook_secret_pending_last_test_error && <p className="webhook-verification-error" role="alert">{selectedApplication.webhook_secret_pending_last_test_error}</p>}
              </>}
              <div className="webhook-rotation-actions">
                <button className="button button--secondary" type="button" onClick={() => void rotateSelectedWebhookSecret()} disabled={!connected || rotatingApiKey || rotatingWebhookSecret || confirmingWebhookSecretRotation || savingApplication || deletingApplication || checkingWebhook}>{rotatingWebhookSecret ? <RefreshCw size={15} className="spin" /> : <KeyRound size={15} />}{rotatingWebhookSecret ? 'Menerbitkan…' : selectedApplication.webhook_secret_rotation_pending ? 'Terbitkan kandidat baru' : 'Terbitkan whSecret baru'}</button>
                {selectedApplication.webhook_secret_rotation_pending && <button className="button button--secondary" type="button" onClick={() => void verifySelectedWebhook('rotation')} disabled={!connected || checkingWebhook || savingApplication || deletingApplication || !webhookUrlMatchesSaved || !applicationDraft.webhook_url.trim()}>{checkingWebhook ? <RefreshCw size={15} className="spin" /> : <Webhook size={15} />}{checkingWebhook ? 'Menguji kandidat…' : 'Tes kandidat whSecret'}</button>}
                {selectedApplication.webhook_secret_rotation_pending && selectedApplication.webhook_secret_pending_verified_at && <button className="button button--primary" type="button" onClick={() => void confirmSelectedWebhookSecretRotation()} disabled={!connected || rotatingApiKey || rotatingWebhookSecret || confirmingWebhookSecretRotation || checkingWebhook || savingApplication || deletingApplication || !webhookUrlMatchesSaved}>{confirmingWebhookSecretRotation ? <RefreshCw size={15} className="spin" /> : <CheckCircle2 size={15} />}{confirmingWebhookSecretRotation ? 'Mengonfirmasi…' : 'Konfirmasi & aktifkan'}</button>}
              </div>
              <p className="webhook-verification-muted">Tes mengirim challenge <code>webhook.test</code> bertanda tangan <code>X-CGS-Signature</code> menggunakan kandidat saja; tidak membuat payment. Jangan konfirmasi sebelum backend pelanggan menyimpan kedua secret.</p>
            </div>
            <div className="webhook-verification-actions">
              <span>Challenge bertanda tangan <code>webhook.test</code>; tidak membuat payment atau donasi.</span>
              <button className="button button--secondary" type="button" onClick={() => void verifySelectedWebhook()} disabled={!connected || checkingWebhook || savingApplication || deletingApplication || !webhookUrlMatchesSaved || !applicationDraft.webhook_url.trim()}>
                {checkingWebhook ? <RefreshCw size={15} className="spin" /> : visibleWebhookVerificationStatus === 'VERIFIED' ? <CheckCircle2 size={15} /> : <Webhook size={15} />}
                {checkingWebhook ? 'Menguji endpoint…' : 'Tes webhook'}
              </button>
            </div>
          </div>
          <label>Status aplikasi<select value={applicationDraft.status} onChange={(event) => setApplicationDraft((draft) => ({ ...draft, status: event.target.value as AppStatus }))}><option value="ACTIVE">ACTIVE</option><option value="SUSPENDED">SUSPENDED</option></select></label>
          <div className="form-hint"><ShieldCheck size={15} /><span>Relay keluar menggunakan HMAC-SHA256 <code>X-CGS-Signature</code> dengan <code>whSecret</code> spesifik aplikasi. Secret ingress Trakteer <code>X-Webhook-Token</code> terpisah dan tidak dipakai oleh relay ini.</span></div>
          <button className="button button--primary" type="submit" disabled={!connected || savingApplication || checkingWebhook || deletingApplication}>{savingApplication ? <RefreshCw size={15} className="spin" /> : <Save size={15} />}{savingApplication ? 'Menyimpan…' : 'Simpan perubahan'}</button>
        </form>
        <div className="application-danger-zone">
          <div className="application-danger-copy"><strong>Hapus aplikasi</strong><p>{selectedApplication.status !== 'SUSPENDED'
            ? 'Tangguhkan aplikasi dan simpan perubahan terlebih dahulu sebelum menghapusnya.'
            : applicationHasHistory(selectedApplication)
              ? 'Aplikasi memiliki riwayat transaksi atau webhook live/sandbox. Data dipertahankan; aplikasi hanya dapat ditangguhkan.'
              : 'Aplikasi ini belum memiliki riwayat pesanan, pembayaran, atau webhook keluar. Penghapusan permanen juga mencabut kredensial aktif.'}</p></div>
          <button className="button button--danger" type="button" onClick={() => void deleteSelectedApplication()} disabled={!connected || deletingApplication || savingApplication || checkingWebhook || selectedApplication.status !== 'SUSPENDED' || applicationHasHistory(selectedApplication)}>
            {deletingApplication ? <RefreshCw className="spin" size={15} /> : <Trash2 size={15} />}{deletingApplication ? 'Menghapus…' : 'Hapus aplikasi'}
          </button>
        </div>
      </>}
    </section>
  </div>;

  const renderAudit = () => <section className="panel">
    <div className="panel-heading"><div><span className="eyebrow">RIWAYAT AKTIVITAS</span><h3>Audit dan webhook masuk</h3></div><button className="button button--icon" disabled={loading} onClick={() => void loadModule()} aria-label="Muat ulang audit dan webhook masuk"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div>
    <p className="panel-intro">Webhook Trakteer, perubahan status pembayaran, perubahan oleh admin, dan hasil pengiriman ditampilkan dari D1. Data mentah dan secret tidak ditampilkan.</p>
    {!connected ? <ConnectPrompt /> : <>
      <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">EVENT PENYEDIA MASUK</span><h3>Riwayat webhook masuk</h3></div><span className="directory-count mono">{paymentEvents.length} EVENT</span></div>
      {paymentEvents.length === 0 ? <EmptyState title="Belum ada webhook masuk" detail="Event terautentikasi dan hasil pemrosesannya akan tersimpan di D1 saat Trakteer memanggil webhook." /> : <div className="table-scroll"><table><thead><tr><th>Diterima</th><th>ID transaksi</th><th>Pembayaran</th><th>Nominal</th><th>Autentikasi</th><th>Hasil pemrosesan</th></tr></thead><tbody>{paymentEvents.map((event) => <tr key={event.id}>
        <td className="nowrap">{formatDate(event.received_at)}<small className="table-subline">{event.processed_at ? `Diproses · ${formatDate(event.processed_at)}` : 'Belum diproses'}</small></td>
        <td><strong>{event.event_type}</strong><small className="table-subline mono">{event.provider_event_id}</small><small className="table-subline">Referensi penyedia · {event.provider_reference || '—'}</small></td>
        <td><code>{event.payment_id || '—'}</code></td>
        <td className="mono">{event.amount == null ? '—' : formatCurrency(event.amount)}<small className="table-subline">{event.currency || '—'}</small></td>
        <td><span className="actor-pill">{event.auth_method}</span><small className="table-subline">Auth {event.auth_verified ? '✓' : '—'} · HMAC {event.signature_verified ? '✓' : '—'}</small></td>
        <td><span className={statusClass(event.disposition === 'ACCEPTED' ? 'PAID' : event.disposition)}>{event.disposition}</span></td>
      </tr>)}</tbody></table></div>}
      <div className="panel-heading panel-heading--wrap"><div><span className="eyebrow">JENIS AKTOR</span><h3>Log audit</h3></div><span className="directory-count mono">{auditLogs.length} LOG</span></div>
      {auditLogs.length === 0 ? <EmptyState title="Belum ada aktivitas audit" detail="Perubahan admin, transisi pembayaran, dan hasil pengiriman webhook akan tercatat di sini." /> : <div className="table-scroll"><table><thead><tr><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Target</th><th>Ringkasan</th></tr></thead><tbody>{auditLogs.map((log) => <tr key={log.id}><td className="nowrap">{formatDate(log.created_at)}</td><td><span className="actor-pill">{log.actor_name || log.actor_type}</span></td><td><code>{log.action}</code></td><td>{log.target_type}<small className="table-subline">{log.target_id || '—'}</small></td><td className="metadata-cell">{formatMetadata(log.metadata_json)}</td></tr>)}</tbody></table></div>}
    </>}
  </section>;

  const renderDocs = () => <IntegrationGuide onCopy={copy} copied={copied} />;
  const renderTutorial = () => <Tutorial onCopy={copy} copied={copied} onNavigate={openModule} />;

  const renderSettings = () => <div className="content-grid content-grid--settings">
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">STATUS LAYANAN</span><h3>Pengaturan dan konfigurasi</h3></div><button className="button button--icon" disabled={loading} onClick={() => void loadModule()} aria-label="Muat ulang pengaturan"><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div>
      {!connected ? <ConnectPrompt /> : !settings ? <EmptyState title="Memuat konfigurasi" detail="Status binding akan tampil setelah API merespons." /> : <div className="settings-list">
        <SettingRow title="Lingkungan" value={settings.environment} ok={settings.environment === 'production'} />
        <SettingRow title="Domain checkout utama" value={settings.public_base_url || 'Belum diset'} ok={Boolean(settings.public_base_url)} />
        <SettingRow title="Binding database" value={settings.d1_binding} ok={settings.d1_ready} />
        <SettingRow title="Enkripsi kredensial" value={settings.encryption_key_configured ? 'Terkonfigurasi · AES-GCM' : 'Belum dikonfigurasi'} ok={settings.encryption_key_configured} />
        <SettingRow title="Secret token checkout" value={settings.checkout_token_secret_configured ? 'Terkonfigurasi' : 'Belum dikonfigurasi'} ok={settings.checkout_token_secret_configured} />
        <SettingRow title="Token webhook masuk Trakteer · X-Webhook-Token" value={settings.trakteer_webhook_token_source} ok={settings.trakteer_webhook_token_configured} />
        <SettingRow title="Checkout Trakteer" value={settings.trakteer_checkout_ready ? 'Siap · klien Trakteer Zevo Pay' : 'ID pengguna kreator belum diisi'} ok={settings.trakteer_checkout_ready} />
        <SettingRow title="Akses admin" value={settings.admin_key_configured ? 'Terkonfigurasi · sesi HttpOnly (8 jam)' : 'Belum dikonfigurasi'} ok={settings.admin_key_configured} />
      </div>}
    </section>
    <section className="panel panel--dark">
      <span className="eyebrow">KEAMANAN SESI</span><h3>Kunci admin</h3>
      <p>Kunci admin hanya dipakai saat autentikasi awal lalu dihapus dari memori UI. Server menerbitkan cookie host-only HttpOnly, Secure, SameSite=Strict yang berakhir setelah 8 jam. Nilai kunci asli tidak disimpan di localStorage.</p>
      <div className="session-card"><KeyRound size={17} /><span>{connected ? 'Sesi admin aman aktif; data dimuat langsung dari D1.' : 'Belum terhubung.'}</span><button className="button button--secondary" onClick={connected ? disconnect : () => document.getElementById('admin-key')?.focus()}>{connected ? 'Putuskan' : 'Masukkan kunci'}</button></div>
      <div className="security-callout"><ShieldCheck size={16} /><span><strong>Webhook masuk Trakteer:</strong> <code>X-Webhook-Token</code> statis; sumber aktif: {settings?.trakteer_webhook_token_source ?? 'Worker secret atau fallback koneksi terenkripsi'}. Ini bukan HMAC Trakteer.</span></div>
      <div className="security-callout"><Webhook size={16} /><span><strong>Webhook keluar:</strong> HMAC <code>X-CGS-Signature</code> memakai <code>whSecret</code> terpisah untuk tiap aplikasi tujuan.</span></div>
      <div className="security-callout"><AlertTriangle size={16} /><span>Batasi endpoint admin dengan Cloudflare Access atau kebijakan jaringan. Jangan menanam kunci admin ke kode frontend.</span></div>
    </section>
  </div>;

  const content = activeModule === 'overview' ? renderOverview()
    : activeModule === 'mutations' ? renderMutations()
      : activeModule === 'apps' ? renderAppDirectory()
        : activeModule === 'application' ? renderApplication()
          : activeModule === 'webhooks' ? renderWebhooks()
            : activeModule === 'connector' ? renderConnector()
              : activeModule === 'audit' ? renderAudit()
                : activeModule === 'tutorial' ? renderTutorial()
                  : activeModule === 'docs' ? renderDocs()
                    : renderSettings();

  return <div className="app-shell" data-theme={theme}>
    <aside className="sidebar">
      <div className="brand-lockup"><img className="brand-lockup-wordmark" src={theme === 'dark' ? '/zevo-wordmark-dark.png' : '/zevo-wordmark.png'} alt="Zevo Pay · Scan • Bayar • Selesai" /><span className="brand-hub-badge"><ShieldCheck size={13} /> PAYMENT HUB</span></div>
      <div className="workspace-switch"><span className="workspace-avatar">Z</span><span><strong>Zevo Pay</strong><small>{new URL(currentCgsOrigin()).host}</small></span></div>
      <div className="nav-label">MENU UTAMA</div>
      <nav className="main-nav" aria-label="Modul utama">
        {PRIMARY_MODULES.map(({ id, label, description, icon: Icon }) => <button key={id} className={`nav-item ${activeModule === id ? 'nav-item--active' : ''}`} onClick={() => openModule(id)} aria-current={activeModule === id ? 'page' : undefined}><span className="nav-icon"><Icon size={17} /></span><span className="nav-copy"><strong>{label}</strong><small>{description}</small></span>{activeModule === id && <span className="nav-active-dot" />}</button>)}
      </nav>
      <div className="sidebar-bottom">
        <button className="advanced-open-button" onClick={() => setDrawerOpen(true)} aria-expanded={drawerOpen}><Settings size={16} /><span><strong>Operasional lanjutan</strong><small>Panduan · Koneksi · Audit · API · Pengaturan</small></span><ArrowUpRight size={15} /></button>
        <div className="binding-card"><div className="binding-head"><ShieldCheck size={15} /><span>Sesi admin</span>{connected && <i aria-hidden="true" />}</div><strong>{connected ? 'Terhubung' : 'Belum terhubung'}</strong><small>{connected ? 'Akses operasional tersedia' : 'Hubungkan kunci admin untuk memuat data'}</small></div>
        <div className="sidebar-help"><span>Status pembayaran mengikuti webhook terverifikasi.</span><ShieldCheck size={14} /></div>
      </div>
    </aside>
    {drawerOpen && <button className="sidebar-backdrop" aria-label="Tutup menu operasional" onClick={() => setDrawerOpen(false)} />}
    <aside className={`advanced-drawer ${drawerOpen ? 'advanced-drawer--open' : ''}`} role="dialog" aria-modal={drawerOpen} aria-hidden={!drawerOpen} aria-label="Menu operasional lanjutan">
      <div className="advanced-drawer-head"><div className="brand-mark"><Settings size={19} /></div><div><span className="eyebrow">ZEVO PAY</span><strong>Operasional lanjutan</strong></div><button className="button button--icon" onClick={() => setDrawerOpen(false)} aria-label="Tutup menu"><X size={17} /></button></div>
      <p>Alat untuk pengaturan dan pemantauan lebih lanjut. Menu utama tersedia di Ikhtisar, Mutasi, Daftar aplikasi, Aplikasi, dan Webhook keluar.</p>
      <div className="nav-label">OPERASIONAL</div>
      <nav className="main-nav" aria-label="Menu operasional">
        {ADVANCED_MODULES.map(({ id, label, description, icon: Icon }) => <button key={id} className={`nav-item ${activeModule === id ? 'nav-item--active' : ''}`} onClick={() => openModule(id)}><span className="nav-icon"><Icon size={17} /></span><span className="nav-copy"><strong>{label}</strong><small>{description}</small></span>{activeModule === id && <span className="nav-active-dot" />}</button>)}
      </nav>
      <div className="drawer-security-note"><ShieldCheck size={16} /><span>Webhook masuk Trakteer memakai <code>X-Webhook-Token</code>; webhook keluar ke aplikasi memakai <code>X-CGS-Signature</code> dengan kredensial terpisah.</span></div>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left"><button className="mobile-menu" onClick={() => setDrawerOpen(true)} aria-label="Buka menu operasional"><Menu size={20} /></button><div className="breadcrumbs"><span>Zevo Pay</span><b>/</b><strong>{selectedModule.label}</strong></div></div>
        <div className="topbar-right"><ThemeToggle theme={theme} onToggle={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} /><form className="auth-form" onSubmit={connect}><label htmlFor="admin-key"><KeyRound size={14} /><span className="sr-only">Kunci admin</span></label><input id="admin-key" aria-label="Kunci admin" type="password" value={adminKey} onChange={(event) => setAdminKey(event.target.value)} placeholder="Kunci admin" autoComplete="off" /><button type="submit" disabled={connecting || !adminKey.trim()}>{connecting ? <><RefreshCw size={14} className="spin" /> Menghubungkan…</> : connected ? 'Terhubung' : 'Hubungkan'}</button></form></div>
      </header>
      <div className="page-content">
        {!isOnline && <div className="offline-banner" role="status"><WifiOff size={17} /><span><strong>Mode offline</strong> Shell dashboard tersimpan; membuat pembayaran, memeriksa status, dan operasi admin memerlukan koneksi internet.</span></div>}
        <div className="page-heading"><div><div className="eyebrow">ZEVO PAY <span className="heading-divider">/</span> <span className="heading-current">{selectedModule.label.toUpperCase()}</span></div><h1>{activeModule === 'overview' ? 'Operasional pembayaran' : selectedModule.label}</h1><p>{activeModule === 'overview' ? 'Ringkasan transaksi, verifikasi penyedia pembayaran, dan pengiriman webhook ke aplikasi.' : selectedModule.description}</p></div><div className="page-heading-meta"><span className="env-pill"><span className="live-indicator" /> {environmentLabel}</span><button className="button button--icon" aria-label="Muat ulang data" onClick={() => void loadModule()} disabled={!connected || loading}><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div></div>
        {!connected && <div className="connect-strip"><LockKeyhole size={16} /><span>Masukkan kunci admin untuk membaca atau mengubah konfigurasi. Sesi aman selama 8 jam dapat dipulihkan saat halaman dimuat ulang tanpa menyimpan kunci asli di localStorage.</span><button onClick={() => document.getElementById('admin-key')?.focus()}>Masukkan kunci <ArrowUpRight size={13} /></button></div>}
        {content}
        <footer className="app-footer"><span>ZEVO PAY <i>·</i> PAYMENT HUB</span><span><ShieldCheck size={13} /> Status pembayaran berubah setelah webhook terverifikasi.</span></footer>
      </div>
    </main>
    <nav className="bottom-navigation" aria-label="Navigasi utama">
      {PRIMARY_MODULES.map(({ id, label, icon: Icon }) => <button key={id} className={`bottom-nav-item ${activeModule === id ? 'bottom-nav-item--active' : ''}`} onClick={() => openModule(id)} aria-current={activeModule === id ? 'page' : undefined}><span className="bottom-nav-icon"><Icon size={19} /></span><span className="bottom-nav-label">{label}</span></button>)}
    </nav>
    <div className="snackbar-stack" aria-live="polite" aria-relevant="additions text">
      {error && <div className="snackbar snackbar--error" role="alert"><AlertTriangle size={18} /><span>{error}</span><button onClick={() => setError('')} aria-label="Tutup notifikasi"><X size={16} /></button></div>}
      {notice && <div className="snackbar snackbar--success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Tutup notifikasi"><X size={16} /></button></div>}
    </div>
  </div>;
}

function LivePaymentMethodsPanel() {
  const [methods, setMethods] = useState<PublicPaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState('');
  const requestGeneration = useRef(0);

  const loadMethods = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setError('');
    setMethods([]);
    setCheckedAt('');
    try {
      const response = await fetch('/api/v1/payment-methods?include_unavailable=true', { cache: 'no-store' });
      const payload = await response.json().catch(() => ({})) as {
        data?: unknown;
        error?: { message?: string };
      };
      if (!response.ok) throw new Error(payload.error?.message || `Daftar metode gagal dimuat (${response.status}).`);
      if (!Array.isArray(payload.data)) throw new Error('Respons daftar metode tidak valid.');
      const verifiedMethods = payload.data.map((item) => {
        if (!item || typeof item !== 'object') throw new Error('Status metode tidak dapat diverifikasi dari penyedia pembayaran.');
        const method = item as Partial<PublicPaymentMethod>;
        if (typeof method.id !== 'string' || typeof method.label !== 'string' ||
          (method.status !== 'available' && method.status !== 'disabled')) {
          throw new Error('Status metode tidak dapat diverifikasi dari penyedia pembayaran.');
        }
        return method as PublicPaymentMethod;
      });
      if (generation !== requestGeneration.current) return;
      setMethods(verifiedMethods);
      setCheckedAt(new Date().toISOString());
    } catch (err) {
      if (generation !== requestGeneration.current) return;
      setMethods([]);
      setCheckedAt('');
      setError(err instanceof Error ? err.message : 'Tidak dapat memeriksa metode pembayaran sekarang.');
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMethods();
    const timer = window.setInterval(() => void loadMethods(), 60_000);
    return () => window.clearInterval(timer);
  }, [loadMethods]);

  const availableMethods = methods.filter((method) => method.status === 'available');
  const unavailableCount = methods.length - availableMethods.length;
  const qrisCount = availableMethods.filter(isQrisPaymentMethod).length;
  const otherMethodCount = availableMethods.length - qrisCount;
  const summaryStatus = loading ? 'checking' : error ? 'unverified' : availableMethods.length > 0 ? 'available' : 'unavailable';
  const summaryText = loading
    ? 'Memeriksa ketersediaan metode…'
    : error
      ? 'Ketersediaan dari penyedia tidak dapat diverifikasi'
      : availableMethods.length > 0
        ? `${availableMethods.length} metode dilaporkan tersedia oleh penyedia`
        : 'Tidak ada metode yang dilaporkan tersedia oleh penyedia';
  return <section className="panel public-methods-panel" aria-labelledby="public-methods-title" aria-busy={loading}>
    <div className="panel-heading panel-heading--wrap public-methods-heading">
      <div className="public-methods-heading-copy"><span className="eyebrow">METODE PEMBAYARAN UMUM</span><h3 id="public-methods-title">Status metode pembayaran</h3></div>
      <button className="button button--secondary public-methods-refresh" onClick={() => void loadMethods()} disabled={loading} aria-label="Muat ulang metode pembayaran">
        <RefreshCw size={14} className={loading ? 'spin' : ''} /> Muat ulang
      </button>
    </div>
    <div className="public-methods-summary" aria-live="polite">
      <div className="public-methods-summary-count">
        <strong className={`public-methods-summary-status public-methods-summary-status--${summaryStatus}`}>{summaryText}</strong>
        {!loading && !error && methods.length > 0 && <span>Daftar umum: {qrisCount} QRIS · {otherMethodCount} metode lain tersedia{unavailableCount > 0 ? ` · ${unavailableCount} tidak tersedia` : ''}</span>}
      </div>
      <span className="public-methods-summary-meta">{error ? 'Pemeriksaan gagal' : checkedAt ? `Pembaruan terakhir · ${formatDate(checkedAt)}` : 'Menunggu pemeriksaan'}</span>
    </div>
    <div className="public-methods-scope-note" role="note">
      <HeartHandshake size={16} aria-hidden="true" />
      <span><strong>Support Developers:</strong> daftar checkout publik terpisah dan saat ini hanya menerima QRIS. Metode non-QRIS pada daftar umum ini belum ditawarkan di halaman dukungan.</span>
    </div>
    {error && <p className="public-methods-error" role="status"><WifiOff size={14} /><span><strong>Status dari penyedia tidak dapat diverifikasi; metode tidak ditandai tersedia.</strong> {error}</span></p>}
    {methods.length > 0 ? <div className="public-method-grid">{methods.map((method) => {
      const isQris = isQrisPaymentMethod(method);
      return <article className={`public-method-card ${method.status === 'disabled' ? 'public-method-card--disabled' : ''}`} key={method.id}>
        <div className="public-method-card-top">
          <strong><PaymentMethodName methodId={method.id} label={method.label} groupLabel={method.group_label} className="public-method-name-logo" /></strong>
          <span className={`public-method-kind ${isQris ? 'public-method-kind--qris' : 'public-method-kind--alternate'}`}>
            {paymentMethodCategoryLabel(method)}
          </span>
        </div>
        <span className={`public-method-availability public-method-availability--${method.status}`}>
          {method.status === 'available' ? <CheckCircle2 size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
          {method.status === 'available' ? 'Tersedia menurut penyedia' : 'Tidak tersedia menurut penyedia'}
        </span>
        <code>{method.id}</code>
        <small>{method.gateway === 'xendit' ? 'Xendit' : method.gateway === 'midtrans' ? 'Midtrans' : method.gateway || 'Penyedia pembayaran'}{method.min_price != null ? ` · minimum ${formatCurrency(method.min_price)}` : ''}</small>
        {method.description && <p>{method.description}</p>}
      </article>;
    })}</div>
      : loading ? <div className="public-methods-loading"><CircleDashed size={17} className="spin" /> Mengambil status metode…</div>
        : !error && <EmptyState title="Belum ada metode yang tersedia" detail="Penyedia belum melaporkan metode pembayaran aktif saat ini." />}
    <p className="public-methods-caveat">Daftar ini menampilkan metode pembayaran umum Trakteer melalui Xendit dan Midtrans, bukan metode yang diaktifkan untuk Support Developers. Hanya status <code>available</code> dari penyedia yang dihitung; ketersediaan tersebut tidak menjamin sesi checkout siap. Halaman dukungan saat ini hanya menerima QRIS yang ditampilkan langsung. Status PAID tetap menunggu webhook terverifikasi.</p>
  </section>;
}

function ConnectPrompt() {
  return <div className="connect-prompt"><div className="prompt-icon"><LockKeyhole size={18} /></div><div><strong>Data admin terkunci</strong><span>Masukkan kunci admin di bagian atas untuk memuat data.</span></div></div>;
}

function deliveryDiagnosticText(row: Delivery): string {
  return [
    `Aplikasi: ${row.app_name} (${row.app_id})`,
    `ID pengiriman: ${row.id}`,
    `ID event: ${row.event_id || '—'}`,
    `ID pembayaran: ${row.payment_id}`,
    `URL webhook: ${row.target_url}`,
    `Status: ${row.status}`,
    `Percobaan: ${row.attempt_count}/${row.max_attempts}`,
    `Jadwal percobaan ulang berikutnya: ${row.next_attempt_at || '—'}`,
    `HTTP terakhir: ${row.last_http_status ?? '—'}`,
    `Latensi: ${row.latency_ms == null ? '—' : `${row.latency_ms} ms`}`,
    `Kesalahan: ${row.last_error || '—'}`,
    `Diperbarui: ${row.updated_at}`,
    'Isi respons endpoint tidak disimpan oleh sistem.',
  ].join('\n');
}

export function DeliveryTable({ rows, onReplay, replayingId, onCopy, copied, compact = false }: {
  rows: Delivery[];
  onReplay: (id: string) => void;
  replayingId: string;
  onCopy: (label: string, value: string) => void;
  copied: string;
  compact?: boolean;
}) {
  const pageSize = 10;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const matchingRows = useMemo(() => {
    const query = compact ? '' : search.trim().toLocaleLowerCase();
    if (!query) return rows;
    return rows.filter((row) => [
      row.app_name,
      row.app_id,
      row.id,
      row.event_id,
      row.payment_id,
      row.target_url,
      row.status,
      row.attempt_count,
      row.max_attempts,
      row.last_http_status,
      row.last_error,
    ].some((value) => String(value ?? '').toLocaleLowerCase().includes(query)));
  }, [rows, search, compact]);
  const pageCount = Math.max(1, Math.ceil(matchingRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const firstVisibleIndex = (currentPage - 1) * pageSize;
  const visibleRows = matchingRows.slice(firstVisibleIndex, firstVisibleIndex + pageSize);

  useEffect(() => setPage(1), [rows]);

  const copyValue = (label: string, value: string, title: string) => <button className="button button--icon table-copy" type="button" onClick={() => void onCopy(label, value)} aria-label={title} title={title}>
    {copied === label ? <CheckCircle2 size={13} /> : <Copy size={13} />}
  </button>;
  const replayButton = (row: Delivery) => row.status !== 'IN_FLIGHT' && <button className="button button--icon table-replay" type="button" onClick={() => onReplay(row.id)} disabled={replayingId === row.id} title="Masukkan kembali ke antrean" aria-label={`Kirim ulang webhook untuk ${row.app_name}`}>
    <RotateCw size={14} className={replayingId === row.id ? 'spin' : ''} />
  </button>;
  const resultStart = matchingRows.length ? firstVisibleIndex + 1 : 0;
  const resultEnd = Math.min(firstVisibleIndex + pageSize, matchingRows.length);

  return <div className={`delivery-results ${compact ? 'delivery-results--compact' : ''}`}>
    {!compact && <div className="delivery-list-toolbar">
      <div className="delivery-result-count" aria-live="polite">
        <strong>{matchingRows.length}</strong><span>pengiriman cocok</span>
        <small>{rows.length >= 100 ? 'Di antara maksimal 100 data terbaru yang dimuat.' : `${rows.length} data dimuat.`}</small>
      </div>
      <div className="delivery-search-control">
        <label className="delivery-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Cari pengiriman webhook</span><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} maxLength={160} placeholder="Cari aplikasi, ID, URL, atau error" autoComplete="off" /></label>
        {search && <button className="button button--icon delivery-search-clear" type="button" onClick={() => { setSearch(''); setPage(1); }} aria-label="Bersihkan pencarian" title="Bersihkan pencarian"><X size={15} /></button>}
      </div>
    </div>}
    {matchingRows.length === 0 ? <div className="delivery-search-empty"><Search size={19} /><strong>Tidak ada pengiriman yang cocok</strong><span>Coba kata kunci lain atau ubah filter aplikasi dan status.</span></div> : <>
      <div className="table-scroll delivery-table-desktop">
        <table aria-label="Daftar pengiriman webhook keluar"><thead><tr><th>Aplikasi / Pengiriman</th><th>Status</th><th>Percobaan</th><th>HTTP</th><th>Latensi</th><th>Diperbarui</th><th>Aksi</th></tr></thead><tbody>{visibleRows.map((row) => {
          const urlCopyLabel = `delivery-url:${row.id}`;
          const diagnosticCopyLabel = `delivery-diagnostic:${row.id}`;
          return <tr key={row.id}>
            <td>
              <strong>{row.app_name}</strong>
              <div className="delivery-copy-line"><small className="table-subline">ID pengiriman · {row.id}</small><span className="delivery-copy-actions">{copyValue(`delivery-id:${row.id}`, row.id, 'Salin ID pengiriman')}{copyValue(diagnosticCopyLabel, deliveryDiagnosticText(row), 'Salin detail pengiriman')}</span></div>
              {row.event_id && <div className="delivery-copy-line"><small className="table-subline">ID event · {row.event_id}</small>{copyValue(`event-id:${row.id}`, row.event_id, 'Salin ID event')}</div>}
              <div className="delivery-copy-line"><small className="table-subline">ID pembayaran · {row.payment_id}</small>{copyValue(`payment-id:${row.id}`, row.payment_id, 'Salin ID pembayaran')}</div>
              <div className="delivery-url-copy"><small className="table-subline table-url">{row.target_url}</small>{copyValue(urlCopyLabel, row.target_url, 'Salin URL webhook')}</div>
            </td>
            <td><span className={statusClass(row.status)}>{row.status.replace('_', ' ')}</span>{row.last_error && <small className="table-subline table-error">{row.last_error}</small>}</td>
            <td>{row.attempt_count} / {row.max_attempts}</td>
            <td>{row.last_http_status ?? '—'}</td>
            <td>{row.latency_ms == null ? '—' : `${row.latency_ms} ms`}</td>
            <td className="nowrap">{formatDate(row.updated_at)}</td>
            <td><div className="table-row-actions">{replayButton(row)}</div></td>
          </tr>;
        })}</tbody></table>
      </div>
      <div className="delivery-mobile-list" role="list" aria-label="Daftar pengiriman webhook">
        {visibleRows.map((row) => <article className={`delivery-card delivery-card--${row.status.toLowerCase()}`} role="listitem" key={row.id}>
          <div className="delivery-card-heading">
            <div className="delivery-card-app"><strong title={row.app_name}>{row.app_name}</strong><small>Diperbarui · {formatDate(row.updated_at)}</small></div>
            <div className="delivery-card-actions-top"><span className={statusClass(row.status)}>{row.status.replace('_', ' ')}</span>{replayButton(row)}</div>
          </div>
          <div className="delivery-card-id-row">
            <div><span>ID pengiriman</span><code title={row.id}>{row.id}</code></div>
            <div className="delivery-card-icon-actions">{copyValue(`delivery-id:${row.id}`, row.id, 'Salin ID pengiriman')}{copyValue(`delivery-diagnostic:${row.id}`, deliveryDiagnosticText(row), 'Salin semua detail pengiriman')}</div>
          </div>
          <div className="delivery-card-metrics">
            <div><span>Percobaan</span><strong>{row.attempt_count} / {row.max_attempts}</strong></div>
            <div><span>HTTP</span><strong>{row.last_http_status ?? '—'}</strong></div>
            <div><span>Latensi</span><strong>{row.latency_ms == null ? '—' : `${row.latency_ms} ms`}</strong></div>
          </div>
          {row.last_error && <div className="delivery-card-error"><AlertTriangle size={15} aria-hidden="true" /><span>{row.last_error}</span></div>}
          <details className="delivery-card-details">
            <summary><span>Detail pengiriman</span><ChevronDown size={15} aria-hidden="true" /></summary>
            <dl>
              {row.event_id && <div><dt>ID event</dt><dd><code>{row.event_id}</code>{copyValue(`event-id:${row.id}`, row.event_id, 'Salin ID event')}</dd></div>}
              <div><dt>ID pembayaran</dt><dd><code>{row.payment_id}</code>{copyValue(`payment-id:${row.id}`, row.payment_id, 'Salin ID pembayaran')}</dd></div>
              <div className="delivery-card-url"><dt>URL webhook</dt><dd><code>{row.target_url}</code>{copyValue(`delivery-url:${row.id}`, row.target_url, 'Salin URL webhook')}</dd></div>
              {row.last_error && <div className="delivery-card-error-detail"><dt>Kesalahan</dt><dd>{row.last_error}</dd></div>}
              <div><dt>Jadwal berikutnya</dt><dd>{formatDate(row.next_attempt_at)}</dd></div>
              <div><dt>Dibuat</dt><dd>{formatDate(row.created_at)}</dd></div>
            </dl>
            <button className="button button--secondary delivery-copy-details" type="button" onClick={() => void onCopy(`delivery-diagnostic:${row.id}`, deliveryDiagnosticText(row))}>{copied === `delivery-diagnostic:${row.id}` ? <CheckCircle2 size={15} /> : <Copy size={15} />}{copied === `delivery-diagnostic:${row.id}` ? 'Detail tersalin' : 'Salin semua detail'}</button>
          </details>
        </article>)}
      </div>
      {!compact && <div className="delivery-pagination">
        <p aria-live="polite">Menampilkan <strong>{resultStart}–{resultEnd}</strong> dari <strong>{matchingRows.length}</strong> pengiriman · {pageSize} per halaman</p>
        {pageCount > 1 && <nav aria-label="Navigasi halaman pengiriman">
          <button className="button button--secondary" type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1}><ChevronLeft size={15} /><span>Sebelumnya</span></button>
          <span className="delivery-page-number">Halaman {currentPage} dari {pageCount}</span>
          <button className="button button--secondary" type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === pageCount}><span>Berikutnya</span><ChevronRight size={15} /></button>
        </nav>}
      </div>}
    </>}
  </div>;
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

export default App;
