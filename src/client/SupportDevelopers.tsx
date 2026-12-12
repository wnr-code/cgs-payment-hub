import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createSupportPaymentIntent } from './support-payment';
import { isQrisPaymentMethod } from './payment-method-labels';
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

interface SupportPaymentMethod {
  id: string;
  label: string;
  status: 'available';
  gateway: string | null;
  group_label: string;
  min_units: number;
  max_units: number;
  checkout_mode: 'inline_qr';
}

interface SupportInfo {
  creator_handle: string;
  unit_price: number;
  currency: 'IDR';
  default_payment_method: string | null;
  payment_methods: SupportPaymentMethod[];
  checkout_mode: 'inline_qr';
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function isSupportPaymentMethod(value: unknown): value is SupportPaymentMethod {
  if (!value || typeof value !== 'object') return false;
  const method = value as Partial<SupportPaymentMethod>;
  return typeof method.id === 'string' && method.id.length > 0 && typeof method.label === 'string' && method.label.length > 0 &&
    method.status === 'available' && (typeof method.gateway === 'string' || method.gateway === null) &&
    typeof method.group_label === 'string' && typeof method.min_units === 'number' &&
    Number.isSafeInteger(method.min_units) && method.min_units >= 1 && typeof method.max_units === 'number' &&
    Number.isSafeInteger(method.max_units) && method.max_units >= method.min_units && method.checkout_mode === 'inline_qr';
}

function supportMethodBrand(method: SupportPaymentMethod): string {
  if (method.gateway === 'xendit') return 'xendit';
  if (method.gateway === 'midtrans') return 'midtrans';
  if (isQrisPaymentMethod(method)) return 'qris';
  return 'generic';
}

function supportMethodGatewayLabel(gateway: string | null): string | null {
  if (gateway === 'xendit') return 'Xendit';
  if (gateway === 'midtrans') return 'Midtrans';
  return gateway;
}

export default function SupportDevelopers() {
  const [supportInfo, setSupportInfo] = useState<SupportInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [infoError, setInfoError] = useState('');
  const [unitCount, setUnitCount] = useState(1);
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState('');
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
            !Array.isArray(payload.payment_methods) || !payload.payment_methods.every(isSupportPaymentMethod) ||
            (payload.default_payment_method !== null && typeof payload.default_payment_method !== 'string') ||
            (payload.payment_methods.length > 0 && payload.default_payment_method === null) ||
            (payload.default_payment_method !== null && !payload.payment_methods.some((method) => method.id === payload.default_payment_method)) ||
            payload.checkout_mode !== 'inline_qr') {
          throw new Error('Konfigurasi checkout dukungan tidak valid.');
        }
        if (mounted) {
          setSupportInfo(payload);
          setSelectedPaymentMethodId(payload.default_payment_method ?? '');
          const defaultMethod = payload.payment_methods.find((method) => method.id === payload.default_payment_method);
          setUnitCount(defaultMethod?.min_units ?? 1);
          setInfoError('');
        }
      })
      .catch((error: unknown) => {
        if (mounted) setInfoError(error instanceof Error ? error.message : 'Tidak dapat memuat konfigurasi dukungan.');
      })
      .finally(() => { if (mounted) setLoadingInfo(false); });
    return () => { mounted = false; };
  }, []);

  const selectedPaymentMethod = supportInfo?.payment_methods.find((method) => method.id === selectedPaymentMethodId) ?? null;
  const defaultPaymentMethod = supportInfo
    ? supportInfo.payment_methods.find((method) => method.id === supportInfo.default_payment_method) ?? null
    : null;
  const selectedPaymentMethodReady = Boolean(selectedPaymentMethod?.status === 'available');
  const amount = supportInfo && selectedPaymentMethod ? supportInfo.unit_price * unitCount : 0;
  const quickUnits = useMemo(() => {
    if (!selectedPaymentMethod) return [];
    const { min_units: minUnits, max_units: maxUnits } = selectedPaymentMethod;
    return [...new Set([minUnits, 1, 2, 3, 5, 10, maxUnits])]
      .filter((units) => units >= minUnits && units <= maxUnits)
      .sort((left, right) => left - right);
  }, [selectedPaymentMethod]);

  async function createCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supportInfo || !selectedPaymentMethod || !selectedPaymentMethodReady || creating || amount <= 0) return;
    setCreating(true);
    setCreateError('');
    setCreateNotice('');
    if (!idempotencyKey.current) idempotencyKey.current = `support-${crypto.randomUUID()}`;

    try {
      const { response, payload } = await createSupportPaymentIntent(amount, selectedPaymentMethod.id, idempotencyKey.current);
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
          payload.payment_instructions.payment_method !== selectedPaymentMethod.id ||
          payload.payment_instructions.payment_method_label !== selectedPaymentMethod.label || !payload.payment_instructions.qr_string ||
          payload.payment_instructions.checkout_url || !payload.checkout_url) {
        throw new Error(`Instruksi QR inline ${selectedPaymentMethod.label} belum tersedia untuk nominal ini. Checkout tidak dialihkan ke provider; intent yang sama dipertahankan agar tidak membuat transaksi duplikat.`);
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

  function changePaymentMethod(nextMethodId: string) {
    const method = supportInfo?.payment_methods.find((item) => item.id === nextMethodId);
    if (!method || method.status !== 'available') return;
    const minUnits = method.min_units;
    const maxUnits = method.max_units;
    idempotencyKey.current = '';
    setSelectedPaymentMethodId(method.id);
    setUnitCount((current) => Math.min(maxUnits, Math.max(minUnits, current)));
    setCreateError('');
    setCreateNotice('');
  }

  function changeUnits(next: number) {
    if (!selectedPaymentMethod || selectedPaymentMethod.status !== 'available') return;
    const bounded = Math.min(selectedPaymentMethod.max_units, Math.max(selectedPaymentMethod.min_units, Math.floor(next)));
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
                  <span className="support-unit-label">{supportInfo
                    ? selectedPaymentMethod ? `${selectedPaymentMethod.label} · ${formatCurrency(supportInfo.unit_price)} / unit` : 'Metode inline belum tersedia'
                    : 'Memuat harga unit…'}</span>
                </div>
                <div className="support-amount-stepper">
                  <button type="button" className="support-stepper-button" onClick={() => changeUnits(unitCount - 1)} disabled={!selectedPaymentMethodReady || unitCount <= (selectedPaymentMethod?.min_units ?? 1)} aria-label="Kurangi jumlah unit">
                    <Minus className="support-icon-control" size={17} />
                  </button>
                  <div className="support-amount-value" aria-live="polite">
                    <small>{selectedPaymentMethodReady ? `${unitCount} UNIT DUKUNGAN` : 'NOMINAL BELUM TERSEDIA'}</small>
                    <strong>{selectedPaymentMethodReady ? formatCurrency(amount) : '—'}</strong>
                  </div>
                  <button type="button" className="support-stepper-button" onClick={() => changeUnits(unitCount + 1)} disabled={!selectedPaymentMethodReady || unitCount >= (selectedPaymentMethod?.max_units ?? 0)} aria-label="Tambah jumlah unit">
                    <Plus className="support-icon-control" size={17} />
                  </button>
                </div>
                {quickUnits.length > 1 && <div className="support-quick-amounts" aria-label="Pilihan jumlah unit">
                  {quickUnits.map((units) => <button type="button" key={units} className={unitCount === units ? 'support-quick-amount support-quick-amount--active' : 'support-quick-amount'} onClick={() => changeUnits(units)}>{units} unit</button>)}
                </div>}
              </div>

              <section className="support-method-picker" aria-labelledby="support-method-picker-title">
                <div className="support-method-picker-heading">
                  <span><small>METODE PEMBAYARAN</small><strong id="support-method-picker-title">Pilih metode inline</strong></span>
                  <span className="support-method-default">{defaultPaymentMethod ? `${defaultPaymentMethod.label.toUpperCase()} · DEFAULT` : 'QRIS BELUM TERSEDIA'}</span>
                </div>
                {supportInfo?.payment_methods.length ? <div className="support-method-options" role="group" aria-label="Metode pembayaran yang tersedia">
                  {supportInfo.payment_methods.map((method) => {
                    const brand = supportMethodBrand(method);
                    const selected = selectedPaymentMethodId === method.id;
                    const statusLabel = 'Tersedia · QR inline';
                    return <button
                      type="button"
                      key={method.id}
                      className={`support-method-option support-method-option--${brand} ${selected ? 'support-method-option--selected' : ''}`}
                      onClick={() => changePaymentMethod(method.id)}
                      disabled={method.status !== 'available' || creating}
                      aria-pressed={selected}
                      aria-label={`${method.label}, ${statusLabel}`}
                    >
                      <span className={`support-method-option-brand support-method-option-brand--${brand}`} aria-hidden="true">
                        {isQrisPaymentMethod(method) ? <QrCode size={20} /> : <WalletCards size={20} />}
                      </span>
                      <span className="support-method-option-copy">
                        <strong>{method.label}</strong>
                        <small>{[supportMethodGatewayLabel(method.gateway), method.group_label || 'Pembayaran inline'].filter(Boolean).join(' · ')}</small>
                      </span>
                      <span className="support-method-option-status support-method-option-status--available">{statusLabel}</span>
                      {selected && <Check className="support-method-option-check" size={16} aria-hidden="true" />}
                    </button>;
                  })}
                </div> : loadingInfo
                  ? <div className="support-methods-empty"><RefreshCw className="support-spin" size={15} /> Memeriksa metode inline…</div>
                  : !infoError && <div className="support-methods-empty" role="status">Belum ada metode QR inline terverifikasi. Metode yang memerlukan halaman gateway disembunyikan agar tidak ada pengalihan.</div>}
                <p className="support-method-picker-note">Metode harus tersedia upstream dan sudah terverifikasi menghasilkan QR inline di CGS Pay. Status upstream saja tidak cukup; QRIS tetap menjadi pilihan default.</p>
              </section>

              {(infoError || createError) && <div className="support-form-alert" role="alert"><CircleHelp className="support-icon-pulse" size={15} /><span>{infoError || createError}</span></div>}
              {createNotice && <div className="support-form-notice" role="status"><Check className="support-icon-pulse" size={15} /><span>{createNotice}</span></div>}

              <button className="support-primary-cta" type="submit" disabled={!supportInfo || loadingInfo || Boolean(infoError) || !selectedPaymentMethodReady || creating}>
                {creating ? <RefreshCw className="support-spin" size={18} /> : <HeartHandshake className="support-icon-bob" size={19} />}
                <span>{creating ? 'Menyiapkan checkout…' : 'Lanjut ke checkout CGS Pay'}</span>
                {!creating && <ArrowRight className="support-icon-arrow" size={18} />}
              </button>
              <div className="support-cta-note"><LockKeyhole className="support-icon-float" size={13} /><span>Pembayaran tetap di CGS Pay. Metode yang memerlukan redirect ke gateway tidak ditampilkan.</span></div>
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
            <div className="support-floating-chip support-floating-chip--top"><span className="support-chip-icon"><CreditCard className="support-icon-float" size={14} /></span><span><small>PAYMENT ROUTE</small><strong>{selectedPaymentMethod ? `CGS Pay → ${selectedPaymentMethod.label}` : 'Belum tersedia'}</strong></span></div>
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
              <p>CGS membuat intent untuk metode inline yang dipilih lewat server. Metode gateway eksternal tidak ditawarkan.</p>
            </article>
            <article className="support-step">
              <div className="support-step-top"><span>03</span><QrCode className="support-icon-float" size={18} /></div>
              <h3>Bayar di halaman CGS</h3>
              <p>Instruksi QR tampil langsung di checkout CGS tanpa redirect provider. Status berubah setelah konfirmasi pembayaran resmi.</p>
            </article>
          </div>
        </section>

        <section className="support-payment-note" aria-label="Catatan metode pembayaran">
          <span className="support-note-icon"><CircleHelp className="support-icon-float support-icon-float--blue" size={19} /></span>
          <div>
            <span className="support-section-kicker">TANPA PENGALIHAN KE PROVIDER</span>
            <p>
              Metode yang ditawarkan harus berstatus tersedia upstream dan sudah terverifikasi menghasilkan instruksi QR
              yang bisa dibayar langsung di CGS Pay; status upstream saja tidak cukup. QRIS tetap menjadi default. Metode
              yang memerlukan halaman gateway atau redirect disembunyikan, dan checkout dihentikan bila tidak ada metode
              inline yang siap. Pembayaran tidak dialihkan ke situs provider.
            </p>
          </div>
          <span className="support-note-lock"><LockKeyhole className="support-icon-pulse" size={16} /></span>
        </section>

        <footer className="support-footer">
          <div><span className="support-footer-brand">BRIDGE <span>CGS PAY</span></span><span className="support-footer-separator">/</span><span>Support Developers</span></div>
          <span className="support-footer-trust"><Check className="support-icon-pulse" size={14} /> {selectedPaymentMethod ? `${selectedPaymentMethod.label} · inline` : 'Metode inline belum tersedia'} · checkout dan status tetap di CGS Pay.</span>
        </footer>
      </div>
    </main>
  );
}
