import { ShieldCheck } from 'lucide-react';
import { supportProviderTeasers } from './support-provider-teasers';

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

      <div className="support-provider-grid" aria-label="Kandidat platform dukungan yang belum tersedia">
        {supportProviderTeasers.map((provider) => (
          <article className={`support-provider-card support-provider-card--${provider.id}`} key={provider.id}>
            <div className="support-provider-card-top">
              <div className="support-provider-mark">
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
        ))}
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
