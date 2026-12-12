import { ShieldCheck } from 'lucide-react';
import { supportProviderTeasers, type SupportProviderTeaser } from './support-provider-teasers';

const providerLanes = [
  {
    id: 'early',
    direction: 'left',
    label: 'KANDIDAT PLATFORM · ARAH KIRI',
    providers: supportProviderTeasers.slice(0, 4),
  },
  {
    id: 'later',
    direction: 'right',
    label: 'KANDIDAT PLATFORM · ARAH KANAN',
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
        <span className="support-provider-status">Segera hadir</span>
      </div>
      <div className="support-provider-card-bottom">
        <div>
          <h3>{provider.name}</h3>
          <span className="support-provider-phase">{provider.phase}</span>
        </div>
        <span className="support-provider-unavailable">Belum tersedia</span>
      </div>
    </article>
  );
}

function ProviderLane({ lane }: { lane: typeof providerLanes[number] }) {
  return (
    <div
      className={`support-provider-lane support-provider-lane--${lane.direction}`}
      role="group"
      aria-labelledby={`support-provider-lane-${lane.id}-label`}
    >
      <span className="support-provider-lane-label" id={`support-provider-lane-${lane.id}-label`}>{lane.label}</span>
      <div className="support-provider-marquee">
        <div className={`support-provider-track support-provider-track--${lane.direction}`}>
          <div className="support-provider-set" role="list" aria-label={lane.label}>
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

export default function SupportProviderTeasers() {
  return (
    <section className="support-alternatives" aria-labelledby="support-alternatives-title">
      <div className="support-section-heading support-alternatives-heading">
        <div>
          <span className="support-section-kicker">ARAH BERIKUTNYA · MULTI-PLATFORM</span>
          <h2 id="support-alternatives-title">Lebih banyak pilihan, satu per satu.</h2>
        </div>
        <p>
          Kami sedang menjajaki platform dukungan lain. Untuk sekarang, ini hanya gambaran roadmap—belum bisa dipilih
          atau dipakai untuk checkout.
        </p>
      </div>

      <div className="support-provider-lanes" role="group" aria-label="Kandidat platform dukungan yang belum tersedia">
        {providerLanes.map((lane) => <ProviderLane key={lane.id} lane={lane} />)}
      </div>

      <div className="support-provider-note" role="note">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          Kartu ini hanya penanda roadmap—bukan integrasi aktif dan tidak membuka metode pembayaran. Checkout yang
          tersedia saat ini tetap QRIS inline melalui Trakteer <strong>@lanteraku</strong>. Ketersediaan metode, API,
          webhook, biaya, dan settlement tiap kandidat belum diverifikasi.
        </span>
      </div>
    </section>
  );
}
