import { ArrowRight, Check, QrCode, ShieldCheck } from 'lucide-react';
import { supportProviderTeasers, type SupportProviderTeaser } from './support-provider-teasers';

const providerLanes = [
  {
    id: 'first',
    direction: 'left',
    label: 'Pilihan platform lain, baris pertama',
    providers: supportProviderTeasers.slice(0, 4),
  },
  {
    id: 'second',
    direction: 'right',
    label: 'Pilihan platform lain, baris kedua',
    providers: supportProviderTeasers.slice(4),
  },
] as const;

function ProviderCard({ provider }: { provider: SupportProviderTeaser }) {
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
        <span className="support-provider-status">Belum tersedia</span>
      </div>
      <div className="support-provider-card-bottom">
        <h3>{provider.name}</h3>
      </div>
    </article>
  );
}

function ProviderLane({ lane }: { lane: typeof providerLanes[number] }) {
  return (
    <div
      className={`support-provider-lane support-provider-lane--${lane.direction}`}
      role="group"
      aria-label={lane.label}
    >
      <div className="support-provider-marquee">
        <div className={`support-provider-track support-provider-track--${lane.direction}`}>
          <div className="support-provider-set" role="list" aria-label="Platform lain yang belum tersedia">
            {lane.providers.map((provider) => <ProviderCard key={provider.id} provider={provider} />)}
          </div>
          <div className="support-provider-set" role="list" aria-hidden="true">
            {lane.providers.map((provider) => <ProviderCard key={provider.id} provider={provider} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

function AvailableTrakteerCard() {
  return (
    <article className="support-provider-current" aria-labelledby="support-provider-current-title">
      <span className="support-provider-current-mark" aria-hidden="true"><QrCode size={22} /></span>
      <div className="support-provider-current-copy">
        <span className="support-provider-current-kicker">METODE PEMBAYARAN</span>
        <h3 id="support-provider-current-title">Trakteer</h3>
        <p>QRIS · @lanteraku</p>
      </div>
      <span className="support-provider-current-status"><Check size={13} aria-hidden="true" /> Tersedia</span>
      <a className="support-provider-current-link" href="#support-checkout">
        Pilih nominal dukungan <ArrowRight size={15} aria-hidden="true" />
      </a>
    </article>
  );
}

export default function SupportProviderTeasers() {
  return (
    <section className="support-alternatives" aria-labelledby="support-alternatives-title">
      <div className="support-section-heading support-alternatives-heading">
        <div>
          <span className="support-section-kicker">METODE DUKUNGAN</span>
          <h2 id="support-alternatives-title">Dukung melalui Trakteer.</h2>
        </div>
        <p>
          Pembayaran QRIS tersedia melalui Trakteer untuk akun @lanteraku. Platform lain yang ditampilkan di bawah ini
          belum dapat digunakan.
        </p>
      </div>

      <AvailableTrakteerCard />

      <div className="support-provider-lanes" role="group" aria-label="Platform lain yang belum tersedia">
        {providerLanes.map((lane) => <ProviderLane key={lane.id} lane={lane} />)}
      </div>

      <div className="support-provider-note" role="note">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>Ketersediaan platform lain akan diperbarui pada halaman ini.</span>
      </div>
    </section>
  );
}
