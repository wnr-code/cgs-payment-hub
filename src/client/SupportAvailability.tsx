import { useEffect, useState } from 'react';
import { AppWindow, Check, Clock, RefreshCw } from 'lucide-react';

interface PublicApplication {
  name: string;
}

function isPublicApplication(value: unknown): value is PublicApplication {
  if (!value || typeof value !== 'object') return false;
  const application = value as Partial<PublicApplication>;
  return typeof application.name === 'string' && application.name.trim().length > 0 && application.name.length <= 120;
}

function RegisteredApplicationCard({ application }: { application: PublicApplication }) {
  return (
    <li className="support-application-card">
      <span className="support-application-icon" aria-hidden="true">
        {application.name.trim().charAt(0).toLocaleUpperCase('id-ID')}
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
        <p>Saat ini Trakteer menjadi satu-satunya konektor yang aktif dan dapat digunakan. Konektor lainnya belum tersedia.</p>
      </div>

      <ul className="support-connector-list" aria-label="Status konektor Bridge CGS Pay">
        <li className="support-connector-card support-connector-card--active">
          <span className="support-connector-mark" aria-hidden="true">
            <img src="/provider-logos/trakteer-logo.png" alt="" decoding="async" />
          </span>
          <div className="support-connector-copy">
            <span className="support-connector-label">KONEKTOR AKTIF</span>
            <h3>Trakteer</h3>
            <p>QRIS tersedia</p>
          </div>
          <span className="support-connector-status support-connector-status--active"><Check size={13} aria-hidden="true" /> Aktif</span>
        </li>
        <li className="support-connector-card support-connector-card--unavailable">
          <span className="support-connector-placeholder" aria-hidden="true"><Clock size={21} /></span>
          <div className="support-connector-copy">
            <span className="support-connector-label">KONEKTOR LAINNYA</span>
            <h3>Belum tersedia</h3>
            <p>Belum dapat digunakan di CGS Pay.</p>
          </div>
          <span className="support-connector-status support-connector-status--unavailable">Tidak tersedia</span>
        </li>
      </ul>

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
