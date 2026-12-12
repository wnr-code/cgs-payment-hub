import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { supportProviderTeasers, type SupportProviderTeaser } from './support-provider-teasers';

const providerLanes = [
  {
    id: 'first',
    direction: 'left',
    label: 'Platform lain yang masih dalam rencana, baris pertama',
    providers: supportProviderTeasers.slice(0, 4),
  },
  {
    id: 'second',
    direction: 'right',
    label: 'Platform lain yang masih dalam rencana, baris kedua',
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
        <span className="support-provider-status">Dalam rencana</span>
      </div>
      <div className="support-provider-card-bottom">
        <h3>{provider.name}</h3>
        <p className="support-provider-description">{provider.description}</p>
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
          <div className="support-provider-set" role="list" aria-label="Platform lain yang masih dalam rencana">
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
      <span className="support-provider-current-mark" aria-hidden="true">
        <img src="/provider-logos/trakteer-logo.png" alt="" decoding="async" />
      </span>
      <div className="support-provider-current-copy">
        <span className="support-provider-current-kicker">PLATFORM TERSEDIA</span>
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
          <span className="support-section-kicker">PLATFORM DUKUNGAN</span>
          <h2 id="support-alternatives-title">Dukung melalui Trakteer.</h2>
        </div>
        <p>
          Saat ini, Trakteer tersedia untuk pembayaran QRIS ke akun @lanteraku. Platform lain yang ditampilkan di bawah
          ini masih dalam rencana.
        </p>
      </div>

      <AvailableTrakteerCard />

      <div className="support-provider-lanes" role="group" aria-label="Platform lain yang masih dalam rencana">
        {providerLanes.map((lane) => <ProviderLane key={lane.id} lane={lane} />)}
      </div>

      <div className="support-provider-note" role="note">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>Halaman ini akan diperbarui jika platform lain sudah tersedia.</span>
      </div>
    </section>
  );
}
