import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createSupportPaymentIntent } from './support-payment';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  CreditCard,
  HeartHandshake,
  LockKeyhole,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  WalletCards,
} from 'lucide-react';

interface SupportInfo {
  creator_handle: string;
  unit_price: number;
  currency: 'IDR';
  payment_method: 'midtrans-qris';
  payment_method_label: string;
  min_units: number;
  max_units: number;
  checkout_mode: 'inline_qris';
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

export default function SupportDevelopers() {
  const [supportInfo, setSupportInfo] = useState<SupportInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [infoError, setInfoError] = useState('');
  const [unitCount, setUnitCount] = useState(1);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createNotice, setCreateNotice] = useState('');
  const idempotencyKey = useRef('');

  useEffect(() => {
    let mounted = true;
    void fetch('/api/v1/public/support/info', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (response) => {
        const payload = await response.json() as SupportInfo & { error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message || 'Info checkout dukungan belum tersedia.');
        if (!Number.isSafeInteger(payload.unit_price) || payload.unit_price <= 0 ||
            !Number.isSafeInteger(payload.min_units) || payload.min_units < 1 ||
            !Number.isSafeInteger(payload.max_units) || payload.max_units < payload.min_units ||
            payload.payment_method !== 'midtrans-qris' || payload.checkout_mode !== 'inline_qris') {
          throw new Error('Konfigurasi checkout dukungan tidak valid.');
        }
        if (mounted) {
          setSupportInfo(payload);
          setUnitCount(payload.min_units);
          setInfoError('');
        }
      })
      .catch((error: unknown) => {
        if (mounted) setInfoError(error instanceof Error ? error.message : 'Tidak dapat memuat konfigurasi dukungan.');
      })
      .finally(() => { if (mounted) setLoadingInfo(false); });
    return () => { mounted = false; };
  }, []);

  const amount = supportInfo ? supportInfo.unit_price * unitCount : 0;
  const quickUnits = useMemo(() => {
    if (!supportInfo) return [];
    return [...new Set([supportInfo.min_units, 1, 2, 3, 5, 10, supportInfo.max_units])]
      .filter((units) => units >= supportInfo.min_units && units <= supportInfo.max_units)
      .sort((left, right) => left - right);
  }, [supportInfo]);

  async function createCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supportInfo || creating || amount <= 0) return;
    setCreating(true);
    setCreateError('');
    setCreateNotice('');
    if (!idempotencyKey.current) idempotencyKey.current = `support-${crypto.randomUUID()}`;

    try {
      const { response, payload } = await createSupportPaymentIntent(amount, supportInfo.payment_method, idempotencyKey.current);
      if (!response.ok) {
        idempotencyKey.current = '';
        throw new Error(payload.error?.message || 'Checkout dukungan gagal dibuat.');
      }
      if (response.status === 202 && payload.status === 'PENDING' && !payload.provider_checkout_ready) {
        setCreateNotice('Payment intent masih diproses. Tekan tombol lagi sebentar lagi; permintaan yang sama akan dipulihkan tanpa membuat intent baru.');
        return;
      }
      if (payload.amount !== amount || payload.requested_amount !== amount || payload.status !== 'PENDING' ||
          !payload.provider_checkout_ready || !payload.payment_instructions ||
          payload.payment_instructions.payment_method !== supportInfo.payment_method || !payload.payment_instructions.qr_string ||
          payload.payment_instructions.checkout_url || !payload.checkout_url) {
        throw new Error('QRIS inline belum tersedia untuk nominal ini. Intent yang sama dipertahankan agar tidak membuat transaksi duplikat.');
      }
      const target = new URL(payload.checkout_url, window.location.origin);
      if (target.origin !== window.location.origin || !target.pathname.startsWith('/checkout/')) {
        throw new Error('Checkout tidak berada di domain CGS Pay. Intent yang sama dipertahankan; transaksi tidak dialihkan.');
      }
      setCreateNotice('Checkout CGS Pay siap. Membuka halaman pembayaran…');
      window.location.assign(`${target.pathname}${target.search}${target.hash}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Tidak dapat membuat checkout. Coba lagi.');
    } finally {
      setCreating(false);
    }
  }

  function changeUnits(next: number) {
    if (!supportInfo) return;
    const bounded = Math.min(supportInfo.max_units, Math.max(supportInfo.min_units, Math.floor(next)));
    if (bounded !== unitCount) idempotencyKey.current = '';
    setUnitCount(bounded);
    setCreateError('');
    setCreateNotice('');
  }

  return (
    <main className="support-page">
      <div className="support-ambient support-ambient--one" aria-hidden="true" />
      <div className="support-ambient support-ambient--two" aria-hidden="true" />

      <div className="support-shell">
        <header className="support-header">
          <a className="support-brand" href="/cgs_payment_hub.html" aria-label="Kembali ke CGS Payment Hub">
            <img className="support-brand-logo" src="/bridge-cgspay-logo-primary.webp" alt="" />
          </a>
          <div className="support-header-actions">
            <span className="support-live"><i /> CGS CHECKOUT</span>
            <a className="support-header-link" href="/cgs_payment_hub.html"><ArrowLeft className="support-icon-arrow" size={15} /> Developer hub</a>
          </div>
        </header>

        <section className="support-hero" aria-labelledby="support-title">
          <div className="support-hero-copy">
            <div className="support-eyebrow"><span className="support-eyebrow-line" /> COMMUNITY / DEVELOPER SUPPORT</div>
            <h1 id="support-title">Bantu kami terus<br /><em>membangun hal baik.</em></h1>
            <p className="support-lede">
              Dukunganmu membantu waktu, infrastruktur, dan eksperimen kecil yang membuat produk digital terus tumbuh.
              Pilih jumlah unit yang nyaman; nominal akhir ditampilkan dengan jelas sebelum membayar.
            </p>

            <div className="support-creator-card">
              <div className="support-creator-avatar" aria-hidden="true"><HeartHandshake className="support-icon-float support-icon-float--heart" size={22} /></div>
              <div className="support-creator-meta">
                <span>SUPPORT ACCOUNT</span>
                <strong>{supportInfo?.creator_handle ?? '@lanteraku'}</strong>
              </div>
              <span className="support-creator-tag">CGS PAY <ShieldCheck className="support-icon-float" size={13} /></span>
            </div>

            <form className="support-donation-form" onSubmit={(event) => void createCheckout(event)}>
              <div className="support-amount-panel">
                <div className="support-amount-heading">
                  <span>PILIH DUKUNGAN</span>
                  <span className="support-unit-label">{supportInfo ? `${formatCurrency(supportInfo.unit_price)} / unit` : 'Memuat harga unit…'}</span>
                </div>
                <div className="support-amount-stepper">
                  <button type="button" className="support-stepper-button" onClick={() => changeUnits(unitCount - 1)} disabled={!supportInfo || unitCount <= supportInfo.min_units} aria-label="Kurangi jumlah unit">
                    <Minus className="support-icon-control" size={17} />
                  </button>
                  <div className="support-amount-value" aria-live="polite">
                    <small>{unitCount} {unitCount === 1 ? 'UNIT DUKUNGAN' : 'UNIT DUKUNGAN'}</small>
                    <strong>{supportInfo ? formatCurrency(amount) : '—'}</strong>
                  </div>
                  <button type="button" className="support-stepper-button" onClick={() => changeUnits(unitCount + 1)} disabled={!supportInfo || unitCount >= (supportInfo?.max_units ?? 0)} aria-label="Tambah jumlah unit">
                    <Plus className="support-icon-control" size={17} />
                  </button>
                </div>
                {quickUnits.length > 1 && <div className="support-quick-amounts" aria-label="Pilihan jumlah unit">
                  {quickUnits.map((units) => <button type="button" key={units} className={unitCount === units ? 'support-quick-amount support-quick-amount--active' : 'support-quick-amount'} onClick={() => changeUnits(units)}>{units} unit</button>)}
                </div>}
              </div>

              <div className="support-payment-method">
                <span className="support-method-icon"><QrCode className="support-icon-float" size={18} /></span>
                <span><small>METODE PEMBAYARAN</small><strong>{supportInfo?.payment_method_label ?? 'QRIS'}</strong></span>
                <span className="support-method-badge">INLINE</span>
              </div>

              {(infoError || createError) && <div className="support-form-alert" role="alert"><CircleHelp className="support-icon-pulse" size={15} /><span>{infoError || createError}</span></div>}
              {createNotice && <div className="support-form-notice" role="status"><Check className="support-icon-pulse" size={15} /><span>{createNotice}</span></div>}

              <button className="support-primary-cta" type="submit" disabled={!supportInfo || loadingInfo || Boolean(infoError) || creating}>
                {creating ? <RefreshCw className="support-spin" size={18} /> : <HeartHandshake className="support-icon-bob" size={19} />}
                <span>{creating ? 'Menyiapkan checkout…' : 'Lanjut ke checkout CGS Pay'}</span>
                {!creating && <ArrowRight className="support-icon-arrow" size={18} />}
              </button>
              <div className="support-cta-note"><LockKeyhole className="support-icon-float" size={13} /><span>Checkout tetap di CGS Pay; API key tidak pernah dikirim ke browser.</span></div>
            </form>
          </div>

          <aside className="support-visual" aria-label="Informasi checkout CGS Pay">
            <div className="support-visual-glow" aria-hidden="true" />
            <div className="support-visual-center">
              <img className="support-logo-base" src="/bridge-cgspay-logo-primary.webp" alt="Logo BRIDGE CGS PAY Payment Hub" />
              <span className="support-logo-fragment support-logo-fragment--northwest" aria-hidden="true" />
              <span className="support-logo-fragment support-logo-fragment--northeast" aria-hidden="true" />
              <span className="support-logo-fragment support-logo-fragment--mid-left" aria-hidden="true" />
              <span className="support-logo-fragment support-logo-fragment--mid-right" aria-hidden="true" />
              <span className="support-logo-fragment support-logo-fragment--southwest" aria-hidden="true" />
              <span className="support-logo-fragment support-logo-fragment--southeast" aria-hidden="true" />
            </div>
            <div className="support-floating-chip support-floating-chip--top"><span className="support-chip-icon"><CreditCard className="support-icon-float" size={14} /></span><span><small>PAYMENT ROUTE</small><strong>CGS Pay → QRIS</strong></span></div>
            <div className="support-floating-chip support-floating-chip--bottom"><span className="support-chip-icon support-chip-icon--blue"><ShieldCheck className="support-icon-float" size={15} /></span><span><small>CHECKOUT</small><strong>Tetap di CGS Pay</strong></span></div>
          </aside>
        </section>

        <section className="support-how" aria-labelledby="support-how-title">
          <div className="support-section-heading">
            <div><span className="support-section-kicker">ALUR DUKUNGAN</span><h2 id="support-how-title">Ringkas, langsung, transparan.</h2></div>
            <p>Nominal unit mengikuti harga aktif kreator. Tidak ada pembulatan diam-diam.</p>
          </div>
          <div className="support-steps">
            <article className="support-step">
              <div className="support-step-top"><span>01</span><CreditCard className="support-icon-float" size={18} /></div>
              <h3>Pilih jumlah unit</h3>
              <p>Harga unit mengikuti konfigurasi dukungan yang aktif dan nominalnya ditampilkan di halaman ini.</p>
            </article>
            <article className="support-step">
              <div className="support-step-top"><span>02</span><WalletCards className="support-icon-float" size={18} /></div>
              <h3>Buat checkout CGS</h3>
              <p>CGS menyiapkan intent QRIS lewat server. Kredensial aplikasi tidak berada di browser.</p>
            </article>
            <article className="support-step">
              <div className="support-step-top"><span>03</span><QrCode className="support-icon-float" size={18} /></div>
              <h3>Bayar di halaman CGS</h3>
              <p>QRIS tampil inline jika data tersedia. Status pembayaran diperbarui setelah konfirmasi resmi diterima.</p>
            </article>
          </div>
        </section>

        <section className="support-payment-note" aria-label="Catatan metode pembayaran">
          <span className="support-note-icon"><CircleHelp className="support-icon-float support-icon-float--blue" size={19} /></span>
          <div>
            <span className="support-section-kicker">TANPA PENGALIHAN KE PROVIDER</span>
            <p>
              Halaman dukungan saat ini menyediakan QRIS inline saja. Nomor rekening atau virtual account belum tersedia
              sebagai data terstruktur pada integrasi yang terverifikasi; metode transfer disembunyikan sampai instruksinya
              bisa ditampilkan dengan aman di CGS Pay. Jika QRIS inline tidak tersedia, checkout dihentikan tanpa mengalihkan
              ke situs lain.
            </p>
          </div>
          <span className="support-note-lock"><LockKeyhole className="support-icon-pulse" size={16} /></span>
        </section>

        <footer className="support-footer">
          <div><span className="support-footer-brand">BRIDGE <span>CGS PAY</span></span><span className="support-footer-separator">/</span><span>Support Developers</span></div>
          <span className="support-footer-trust"><Check className="support-icon-pulse" size={14} /> QRIS · checkout dan status tetap di CGS Pay.</span>
        </footer>
      </div>
    </main>
  );
}
