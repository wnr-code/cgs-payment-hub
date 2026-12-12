import { useEffect, useState } from 'react';
import { AppWindow, Check, RefreshCw, ShieldCheck } from 'lucide-react';
import { supportProviderTeasers, type SupportProviderTeaser } from './support-provider-teasers';
import { PaymentMethodCopy } from './payment-method-brand';

const providerLanes = [
  {
    id: 'first',
    direction: 'left',
    label: 'Platform yang masih direncanakan, baris pertama',
    providers: supportProviderTeasers.slice(0, 4),
  },
  {
    id: 'second',
    direction: 'right',
    label: 'Platform yang masih direncanakan, baris kedua',
    providers: supportProviderTeasers.slice(4),
  },
] as const;

interface PublicApplication {
  name: string;
}

function isPublicApplication(value: unknown): value is PublicApplication {
  if (!value || typeof value !== 'object') return false;
  const application = value as Partial<PublicApplication>;
  return typeof application.name === 'string' && application.name.trim().length > 0 && application.name.length <= 120;
}

function PlannedProviderCard({ provider }: { provider: SupportProviderTeaser }) {
  return (
    <article className={`support-provider-card support-provider-card--${provider.id}`} role="listitem">
      <div className="support-provider-card-top">
        <div className={`support-provider-mark support-provider-mark--${provider.id}`}>
          <img
            src={provider.markUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(event) => {
              event.currentTarget.hidden = true;
              event.currentTarget.nextElementSibling?.removeAttribute('hidden');
            }}
          />
          <span className="support-provider-mark-fallback" hidden aria-hidden="true">{provider.name}</span>
        </div>
        <span className="support-provider-status">Dalam rencana</span>
      </div>
      <div className="support-provider-card-bottom">
        <h4>{provider.name}</h4>
        <p className="support-provider-description"><PaymentMethodCopy text={provider.description} /></p>
      </div>
    </article>
  );
}

function ProviderLane({ lane }: { lane: typeof providerLanes[number] }) {
  return (
    <div className={`support-provider-lane support-provider-lane--${lane.direction}`} role="group" aria-label={lane.label}>
      <div className="support-provider-marquee">
        <div className={`support-provider-track support-provider-track--${lane.direction}`}>
          <div className="support-provider-set" role="list" aria-label="Platform dalam rencana, belum tersedia">
            {lane.providers.map((provider) => <PlannedProviderCard key={provider.id} provider={provider} />)}
          </div>
          <div className="support-provider-set" role="list" aria-hidden="true">
            {lane.providers.map((provider) => <PlannedProviderCard key={provider.id} provider={provider} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

function RegisteredApplicationCard({ application }: { application: PublicApplication }) {
  return (
    <li className="support-application-card">
      <span className="support-application-icon" aria-hidden="true">
        {Array.from(application.name.trim())[0]?.toLocaleUpperCase('id-ID') ?? '?'}
      </span>
      <h3>{application.name}</h3>
    </li>
  );
}

export default function SupportAvailability() {
  const [applications, setApplications] = useState<PublicApplication[]>([]);
  const [loadingApplications, setLoadingApplications] = useState(true);
  const [applicationsError, setApplicationsError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingApplications(true);
    setApplicationsError(false);

    void fetch('/api/v1/public/applications', {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Daftar aplikasi tidak tersedia.');
        const payload: unknown = await response.json();
        if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { applications?: unknown }).applications)) {
          throw new Error('Format daftar aplikasi tidak valid.');
        }
        const rows = (payload as { applications: unknown[] }).applications;
        if (!rows.every(isPublicApplication)) throw new Error('Format daftar aplikasi tidak valid.');
        setApplications(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setApplicationsError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingApplications(false);
      });

    return () => controller.abort();
  }, [reloadKey]);

  return (
    <section className="support-availability" aria-labelledby="support-availability-title">
      <div className="support-section-heading support-availability-heading">
        <div>
          <span className="support-section-kicker">KETERSEDIAAN KONEKTOR</span>
          <h2 id="support-availability-title">Konektor Bridge CGS Pay</h2>
        </div>
        <p>Saat ini hanya Trakteer yang aktif dan dapat digunakan. Platform lain tetap ditampilkan sebagai rencana, belum sebagai konektor atau metode pembayaran yang tersedia.</p>
      </div>

      <ul className="support-connector-list" aria-label="Konektor aktif Bridge CGS Pay">
        <li className="support-connector-card support-connector-card--active">
          <span className="support-connector-mark" aria-hidden="true">
            <img src="/provider-logos/trakteer-logo.png" alt="" decoding="async" />
          </span>
          <div className="support-connector-copy">
            <span className="support-connector-label">KONEKTOR AKTIF</span>
            <h3>Trakteer</h3>
            <p><PaymentMethodCopy text="QRIS tersedia" /></p>
          </div>
          <span className="support-connector-status support-connector-status--active"><Check size={13} aria-hidden="true" /> Aktif</span>
        </li>
      </ul>

      <section className="support-planned-platforms" aria-labelledby="support-planned-platforms-title">
        <div className="support-section-heading support-planned-heading">
          <div>
            <span className="support-section-kicker">BELUM TERSEDIA DI CGS PAY</span>
            <h3 id="support-planned-platforms-title">Platform dalam rencana</h3>
          </div>
          <p>Platform berikut belum dapat dipilih atau digunakan sebagai konektor CGS Pay.</p>
        </div>

        <div className="support-provider-lanes" role="group" aria-label="Platform yang belum tersedia dan masih dalam rencana">
          {providerLanes.map((lane) => <ProviderLane key={lane.id} lane={lane} />)}
        </div>

        <div className="support-provider-note" role="note">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>Logo dan nama di sini hanya menandai rencana; belum menunjukkan integrasi atau opsi pembayaran yang aktif.</span>
        </div>
      </section>

      <section className="support-applications" aria-labelledby="support-applications-title" aria-busy={loadingApplications}>
        <div className="support-section-heading support-applications-heading">
          <div>
            <span className="support-section-kicker">EKOSISTEM CGS PAY</span>
            <h2 id="support-applications-title">Aplikasi terdaftar</h2>
          </div>
          <p>Daftar ini menampilkan aplikasi berstatus aktif yang terdaftar di Bridge CGS Pay.</p>
        </div>

        {loadingApplications && <div className="support-applications-message" role="status">
          <RefreshCw size={16} className="support-applications-spinner" aria-hidden="true" />
          <span>Memuat aplikasi terdaftar…</span>
        </div>}

        {!loadingApplications && applicationsError && <div className="support-applications-message support-applications-message--error" role="alert">
          <span>Daftar aplikasi belum dapat dimuat saat ini.</span>
          <button type="button" className="support-applications-retry" onClick={() => setReloadKey((current) => current + 1)}>
            <RefreshCw size={14} aria-hidden="true" /> Coba lagi
          </button>
        </div>}

        {!loadingApplications && !applicationsError && applications.length === 0 && <div className="support-applications-message" role="status">
          <AppWindow size={17} aria-hidden="true" />
          <span>Belum ada aplikasi aktif yang dapat ditampilkan.</span>
        </div>}

        {!loadingApplications && !applicationsError && applications.length > 0 && <ul className="support-application-grid" aria-label="Aplikasi aktif yang terdaftar di CGS Pay">
          {applications.map((application, index) => <RegisteredApplicationCard
            key={`${application.name}-${index}`}
            application={application}
          />)}
        </ul>}
      </section>
    </section>
  );
}
