import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createSupportPaymentIntent } from './support-payment';
import { getPaymentMethodBrand, PaymentMethodLogo, PaymentMethodName } from './payment-method-brand';
import { useThemePreference } from './theme';
import ThemeToggle from './ThemeToggle';
import { supportQuickUnitCounts } from './support-unit-options';
import SupportAvailability from './SupportAvailability';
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
  category: 'qris';
  checkout_mode: 'inline_qr';
  required_fields: ('phone' | 'cashtag')[];
}

interface SupportInfo {
  creator_handle: string;
  unit_price: number;
  currency: 'IDR';
  default_payment_method: string | null;
  payment_methods: SupportPaymentMethod[];
  checkout_mode: 'inline_qr' | null;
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
  const requiredFields = new Set(['phone', 'cashtag']);
  const validCheckoutMode = method.category === 'qris' && method.checkout_mode === 'inline_qr';
  return typeof method.id === 'string' && method.id.length > 0 && typeof method.label === 'string' && method.label.length > 0 &&
    method.status === 'available' && (typeof method.gateway === 'string' || method.gateway === null) &&
    typeof method.group_label === 'string' && typeof method.min_units === 'number' &&
    Number.isSafeInteger(method.min_units) && method.min_units >= 1 && typeof method.max_units === 'number' &&
    Number.isSafeInteger(method.max_units) && method.max_units >= method.min_units &&
    method.category === 'qris' && validCheckoutMode &&
    Array.isArray(method.required_fields) && method.required_fields.every((field) => typeof field === 'string' && requiredFields.has(field));
}

function supportPaymentMethodLabel(method: SupportPaymentMethod): string {
  return method.category === 'qris' ? 'QRIS' : 'Metode pembayaran';
}

export default function SupportDevelopers() {
  const [theme, setTheme] = useThemePreference();
  const [supportInfo, setSupportInfo] = useState<SupportInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [infoError, setInfoError] = useState('');
  const [infoLoadAttempt, setInfoLoadAttempt] = useState(0);
  const [unitCount, setUnitCount] = useState(1);
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState('');
  const [methodPhone, setMethodPhone] = useState('');
  const [methodCashtag, setMethodCashtag] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createNotice, setCreateNotice] = useState('');
  const idempotencyKey = useRef('');

  useEffect(() => {
    let mounted = true;
    setLoadingInfo(true);
    setInfoError('');
    void fetch('/api/v1/public/support/info', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (response) => {
        const payload = await response.json() as SupportInfo;
        if (!response.ok) throw new Error('Informasi pembayaran belum tersedia.');
        if (!Number.isSafeInteger(payload.unit_price) || payload.unit_price <= 0 ||
            !Array.isArray(payload.payment_methods) || !payload.payment_methods.every(isSupportPaymentMethod) ||
            (payload.default_payment_method !== null && typeof payload.default_payment_method !== 'string') ||
            (payload.payment_methods.length > 0 && payload.default_payment_method === null) ||
            (payload.default_payment_method !== null && !payload.payment_methods.some((method) => method.id === payload.default_payment_method)) ||
            ![null, 'inline_qr'].includes(payload.checkout_mode) ||
            (payload.default_payment_method !== null &&
              payload.payment_methods.find((method) => method.id === payload.default_payment_method)?.checkout_mode !== payload.checkout_mode) ||
            (payload.default_payment_method === null && payload.checkout_mode !== null)) {
          throw new Error('Informasi pembayaran belum dapat ditampilkan.');
        }
        if (mounted) {
          setSupportInfo(payload);
          setSelectedPaymentMethodId(payload.default_payment_method ?? '');
          const defaultMethod = payload.payment_methods.find((method) => method.id === payload.default_payment_method);
          setUnitCount(defaultMethod?.min_units ?? 1);
          setInfoError('');
        }
      })
      .catch(() => {
        if (mounted) setInfoError('Informasi pembayaran belum dapat dimuat. Periksa koneksi Anda lalu coba lagi.');
      })
      .finally(() => { if (mounted) setLoadingInfo(false); });
    return () => { mounted = false; };
  }, [infoLoadAttempt]);

  const selectedPaymentMethod = supportInfo?.payment_methods.find((method) => method.id === selectedPaymentMethodId) ?? null;
  const defaultPaymentMethod = supportInfo
    ? supportInfo.payment_methods.find((method) => method.id === supportInfo.default_payment_method) ?? null
    : null;
  const selectedPaymentMethodReady = Boolean(selectedPaymentMethod?.status === 'available');
  const amount = supportInfo && selectedPaymentMethod ? supportInfo.unit_price * unitCount : 0;
  const quickUnits = useMemo(() => {
    if (!selectedPaymentMethod) return [];
    return supportQuickUnitCounts(selectedPaymentMethod.min_units, selectedPaymentMethod.max_units);
  }, [selectedPaymentMethod]);

  async function createCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supportInfo || !selectedPaymentMethod || !selectedPaymentMethodReady || creating || amount <= 0) return;
    setCreating(true);
    setCreateError('');
    setCreateNotice('');
    if (!idempotencyKey.current) idempotencyKey.current = `support-${crypto.randomUUID()}`;

    try {
      const methodFields = {
        ...(selectedPaymentMethod.required_fields.includes('phone') ? { phone: methodPhone.trim() } : {}),
        ...(selectedPaymentMethod.required_fields.includes('cashtag') ? { cashtag: methodCashtag.trim() } : {}),
      };
      const { response, payload } = await createSupportPaymentIntent(
        amount,
        selectedPaymentMethod.id,
        idempotencyKey.current,
        methodFields,
      );
      if (!response.ok) {
        idempotencyKey.current = '';
        throw new Error('Pembayaran belum dapat diproses. Silakan coba lagi nanti.');
      }
      if (response.status === 202 && payload.status === 'PENDING' && !payload.provider_checkout_ready) {
        setCreateNotice('Pembayaran sedang disiapkan. Silakan coba lagi dalam beberapa saat.');
        return;
      }
      const instructions = payload.payment_instructions;
      const hasInlineInstructions = Boolean(instructions?.qr_string);
      const hasVerifiedRedirect = Boolean(instructions?.checkout_url);
      const instructionsReady = hasInlineInstructions && !hasVerifiedRedirect;
      if (payload.amount !== amount || payload.requested_amount !== amount || payload.status !== 'PENDING' ||
          !payload.provider_checkout_ready || !instructions || !instructionsReady ||
          instructions.payment_method !== selectedPaymentMethod.id ||
          instructions.payment_method_label !== selectedPaymentMethod.label || !payload.checkout_url) {
        throw new Error('QRIS belum dapat disiapkan saat ini. Silakan coba lagi nanti.');
      }
      const target = new URL(payload.checkout_url, window.location.origin);
      if (target.origin !== window.location.origin || !target.pathname.startsWith('/checkout/')) {
        throw new Error('Halaman pembayaran tidak dapat dibuka saat ini. Silakan coba lagi nanti.');
      }
      setCreateNotice('Pembayaran siap. Membuka halaman pembayaran…');
      window.location.assign(`${target.pathname}${target.search}${target.hash}`);
    } catch {
      setCreateError('Pembayaran belum dapat diproses. Silakan coba lagi nanti.');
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
    setMethodPhone('');
    setMethodCashtag('');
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
    <main className="support-page" data-theme={theme}>
      <div className="support-ambient support-ambient--one" aria-hidden="true" />
      <div className="support-ambient support-ambient--two" aria-hidden="true" />

      <div className="support-shell">
        <header className="support-header">
          <a className="support-brand" href="/cgs_payment_hub.html" aria-label="Kembali ke beranda Zevo Pay">
            <img className="support-brand-logo" src={theme === 'dark' ? '/zevo-wordmark-dark.png' : '/zevo-wordmark.png'} alt="Zevo Pay · Scan • Bayar • Selesai" />
          </a>
          <div className="support-header-actions">
            <span className="support-live"><ShieldCheck size={14} /> PAYMENT HUB</span>
            <ThemeToggle theme={theme} onToggle={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} />
            <a className="support-header-link" href="/cgs_payment_hub.html"><ArrowLeft className="support-icon-arrow" size={15} /> Pusat Pengembang</a>
          </div>
        </header>

        <section className="support-hero" aria-labelledby="support-title">
          <div className="support-hero-copy">
            <div className="support-eyebrow"><span className="support-eyebrow-line" /> DUKUNGAN PENGEMBANGAN</div>
            <h1 id="support-title">Dukung pengembangan<br /><em>produk digital kami.</em></h1>
            <p className="support-lede">
              Kontribusi Anda membantu kami menjaga layanan, meningkatkan kualitas produk, dan menghadirkan fitur baru.
              Pilih nominal sesuai kemampuan; jumlah pembayaran akan ditampilkan sebelum Anda melanjutkan.
            </p>

            <div className="support-creator-card">
              <div className="support-creator-avatar" aria-hidden="true"><HeartHandshake className="support-icon-float support-icon-float--heart" size={22} /></div>
              <div className="support-creator-meta">
                <span>AKUN PENERIMA DUKUNGAN</span>
                <strong>{supportInfo?.creator_handle ?? '@lanteraku'}</strong>
              </div>
              <span className="support-creator-tag">ZEVO PAY <ShieldCheck className="support-icon-float" size={13} /></span>
            </div>

            <form id="support-checkout" className="support-donation-form" tabIndex={-1} onSubmit={(event) => void createCheckout(event)}>
              <div className="support-amount-panel">
                <div className="support-amount-heading">
                  <span>NOMINAL DUKUNGAN</span>
                  <span className="support-unit-label">{supportInfo
                    ? selectedPaymentMethod
                      ? `${supportPaymentMethodLabel(selectedPaymentMethod)} · ${formatCurrency(supportInfo.unit_price)} per unit`
                      : 'Pembayaran QRIS belum tersedia'
                    : 'Memuat informasi pembayaran…'}</span>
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
                {quickUnits.length > 1 && <div className="support-quick-amounts" aria-label="Pilih jumlah unit dukungan">
                  {quickUnits.map((units) => <button type="button" key={units} className={unitCount === units ? 'support-quick-amount support-quick-amount--active' : 'support-quick-amount'} onClick={() => changeUnits(units)} aria-pressed={unitCount === units}>{units} unit</button>)}
                </div>}
              </div>

              <section className="support-method-picker" aria-labelledby="support-method-picker-title">
                <div className="support-method-picker-heading">
                  <span><small>METODE PEMBAYARAN</small><strong id="support-method-picker-title">Pilih metode pembayaran</strong></span>
                  <span className="support-method-default">{defaultPaymentMethod ? `${supportPaymentMethodLabel(defaultPaymentMethod)} · UTAMA` : 'BELUM TERSEDIA'}</span>
                </div>
                {supportInfo?.payment_methods.length ? <div className="support-method-options" role="group" aria-label="Metode pembayaran yang tersedia">
                  {supportInfo.payment_methods.map((method) => {
                    const brand = getPaymentMethodBrand({ id: method.id, label: supportPaymentMethodLabel(method), groupLabel: method.group_label });
                    const selected = selectedPaymentMethodId === method.id;
                    const statusLabel = 'Tersedia';
                    return <button
                      type="button"
                      key={method.id}
                      className={`support-method-option support-method-option--${brand.key} ${selected ? 'support-method-option--selected' : ''}`}
                      onClick={() => changePaymentMethod(method.id)}
                      disabled={method.status !== 'available' || creating}
                      aria-pressed={selected}
                      aria-label={`${supportPaymentMethodLabel(method)}, ${statusLabel}`}
                    >
                      <PaymentMethodLogo
                        methodId={method.id}
                        label={supportPaymentMethodLabel(method)}
                        groupLabel={method.group_label}
                        className={`support-method-option-brand support-method-option-brand--${brand.key}`}
                      />
                      <span className="support-method-option-copy">
                        <strong><PaymentMethodName methodId={method.id} label={supportPaymentMethodLabel(method)} groupLabel={method.group_label} className="support-method-option-name" /></strong>
                        <small>Diproses melalui Trakteer</small>
                      </span>
                      <span className="support-method-option-status support-method-option-status--available">{statusLabel}</span>
                      {selected && <Check className="support-method-option-check" size={16} aria-hidden="true" />}
                    </button>;
                  })}
                </div> : loadingInfo
                  ? <div className="support-methods-empty"><RefreshCw className="support-spin" size={15} /> Memuat metode pembayaran…</div>
                  : !infoError && <div className="support-methods-empty" role="status">Pembayaran QRIS melalui Trakteer belum tersedia. Silakan coba kembali nanti.</div>}
                <p className="support-method-picker-note">Saat ini, pembayaran tersedia melalui QRIS di Trakteer. Platform lain masih dalam rencana.</p>
              </section>

              {selectedPaymentMethod?.required_fields.includes('phone') && <label className="support-method-field">
                <span>Nomor telepon</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  name="support-payment-phone"
                  placeholder="08xxxxxxxxxx"
                  pattern="08[0-9]{6,13}"
                  maxLength={15}
                  value={methodPhone}
                  onChange={(event) => {
                    idempotencyKey.current = '';
                    setMethodPhone(event.target.value);
                    setCreateError('');
                    setCreateNotice('');
                  }}
                  required
                />
                <small>Nomor ini digunakan untuk memproses pembayaran melalui metode yang dipilih.</small>
              </label>}
              {selectedPaymentMethod?.required_fields.includes('cashtag') && <label className="support-method-field">
                <span>Cashtag pembayaran</span>
                <input
                  type="text"
                  autoComplete="off"
                  name="support-payment-cashtag"
                  placeholder="Masukkan cashtag Anda"
                  maxLength={64}
                  value={methodCashtag}
                  onChange={(event) => {
                    idempotencyKey.current = '';
                    setMethodCashtag(event.target.value);
                    setCreateError('');
                    setCreateNotice('');
                  }}
                  required
                />
                <small>Cashtag hanya digunakan jika diperlukan oleh metode pembayaran yang dipilih.</small>
              </label>}

              {(infoError || createError) && <div className={`support-form-alert ${infoError ? 'support-form-alert--retry' : ''}`} role="alert">
                <CircleHelp className="support-icon-pulse" size={15} />
                <span>{infoError || createError}</span>
                {infoError && <button type="button" onClick={() => setInfoLoadAttempt((attempt) => attempt + 1)} disabled={loadingInfo}>
                  {loadingInfo ? <><RefreshCw size={13} className="support-spin" /><span>Memuat…</span></> : 'Coba lagi'}
                </button>}
              </div>}
              {createNotice && <div className="support-form-notice" role="status"><Check className="support-icon-pulse" size={15} /><span>{createNotice}</span></div>}

              <button className="support-primary-cta" type="submit" disabled={!supportInfo || loadingInfo || Boolean(infoError) || !selectedPaymentMethodReady || creating}>
                {creating ? <RefreshCw className="support-spin" size={18} /> : <HeartHandshake className="support-icon-bob" size={19} />}
                <span>{creating ? 'Menyiapkan pembayaran…' : 'Lanjutkan ke pembayaran'}</span>
                {!creating && <ArrowRight className="support-icon-arrow" size={18} />}
              </button>
              <div className="support-cta-note"><LockKeyhole className="support-icon-float" size={13} /><span>Pembayaran QRIS ditampilkan di halaman Zevo Pay. Status dukungan diperbarui setelah pembayaran dikonfirmasi.</span></div>
            </form>
          </div>

          <aside className="support-visual" aria-label="Ilustrasi alur pembayaran dukungan">
            <div className="support-visual-glow" aria-hidden="true" />
            <div
              className="support-flow-visual"
              role="img"
              aria-label="Contoh alur pembayaran: permintaan dukungan diteruskan melalui Zevo Pay ke Trakteer dengan QRIS, lalu status pembayaran dikonfirmasi kembali."
            >
              <div className="support-flow-header">
                <span className="support-flow-title">ALUR PEMBAYARAN QRIS</span>
                <span className="support-flow-simulation"><i aria-hidden="true" /> CONTOH ALUR</span>
              </div>

              <div className="support-flow-sequence">
                <div className="support-flow-node support-flow-node--source">
                  <span className="support-flow-node-icon"><HeartHandshake size={18} /></span>
                  <span className="support-flow-node-copy"><small>SUMBER</small><strong>Dukungan</strong></span>
                </div>
                <span className="support-flow-connector support-flow-connector--first" aria-hidden="true"><i /></span>
                <div className="support-flow-hub">
                  <span className="support-flow-hub-core"><ShieldCheck size={21} /></span>
                  <span className="support-flow-hub-copy"><small>PAYMENT HUB</small><img src="/zevo-mark.svg" alt="" /></span>
                </div>
                <span className="support-flow-connector support-flow-connector--second" aria-hidden="true"><i /></span>
                <div className="support-flow-node support-flow-node--provider">
                  <span className="support-flow-node-icon"><QrCode size={18} /></span>
                  <span className="support-flow-node-copy"><small>KONEKTOR AKTIF</small><strong>Trakteer</strong><em>QRIS</em></span>
                </div>
              </div>

              <div className="support-flow-return">
                <div className="support-flow-return-heading">
                  <span>STATUS PEMBAYARAN</span>
                  <strong><Check size={12} aria-hidden="true" /> Dikonfirmasi</strong>
                </div>
                <span className="support-flow-return-route" aria-hidden="true"><i /></span>
                <span className="support-flow-return-copy">Konfirmasi kembali ke Zevo Pay</span>
              </div>
              <div className="support-flow-caption">ILUSTRASI ALUR · BUKAN TRANSAKSI NYATA</div>
            </div>
          </aside>
        </section>

        <section className="support-how" aria-labelledby="support-how-title">
          <div className="support-section-heading">
            <div><span className="support-section-kicker">CARA MEMBERIKAN DUKUNGAN</span><h2 id="support-how-title">Mudah, jelas, dan transparan.</h2></div>
            <p>Harga per unit dan jumlah pembayaran ditampilkan sebelum Anda menyelesaikan transaksi.</p>
          </div>
          <div className="support-steps">
            <article className="support-step">
              <div className="support-step-top"><span>01</span><CreditCard className="support-icon-float" size={18} /></div>
              <h3>Tentukan nominal dukungan</h3>
              <p>Atur jumlah unit yang ingin Anda berikan. Harga per unit dan total pembayaran akan terlihat sebelum Anda melanjutkan.</p>
            </article>
            <article className="support-step">
              <div className="support-step-top"><span>02</span><WalletCards className="support-icon-float" size={18} /></div>
              <h3>Periksa detail pembayaran</h3>
              <p>Pastikan jumlah dukungan dan metode pembayaran sudah sesuai sebelum Anda melanjutkan.</p>
            </article>
            <article className="support-step">
              <div className="support-step-top"><span>03</span><QrCode className="support-icon-float" size={18} /></div>
              <h3>Bayar melalui QRIS</h3>
              <p>Pindai kode QRIS yang ditampilkan di halaman pembayaran. Status dukungan akan diperbarui setelah pembayaran berhasil dikonfirmasi.</p>
            </article>
          </div>
        </section>

        <SupportAvailability />

        <section className="support-payment-note" aria-label="Informasi pembayaran">
          <span className="support-note-icon"><CircleHelp className="support-icon-float support-icon-float--blue" size={19} /></span>
          <div>
            <span className="support-section-kicker">INFORMASI PEMBAYARAN</span>
            <p>
              Pilih nominal dukungan yang sesuai. Sebelum membayar, periksa kembali jumlah akhir pada aplikasi pembayaran.
            </p>
          </div>
          <span className="support-note-lock"><LockKeyhole className="support-icon-pulse" size={16} /></span>
        </section>

        <footer className="support-footer">
          <div><span className="support-footer-brand">Zevo <span>Pay</span></span><span className="support-footer-separator">/</span><span>Dukungan Pengembang</span></div>
          <span className="support-footer-trust"><Check className="support-icon-pulse" size={14} /> {selectedPaymentMethod ? `QRIS melalui Trakteer · ${supportInfo?.creator_handle ?? '@lanteraku'}` : 'Pembayaran QRIS belum tersedia'}</span>
        </footer>
      </div>
    </main>
  );
}
