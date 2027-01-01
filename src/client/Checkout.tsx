import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CalendarDays, CheckCircle2, ChevronRight, CircleHelp, Clock3, CreditCard, Download, FileText, LockKeyhole, QrCode, RefreshCw, ShieldCheck, ShoppingCart } from 'lucide-react';
import { BRANDED_QR_EXPORT_SIZE, createQrDownloadFilename, createQrModuleMatrix, drawBrandedQrDownload, drawModernQr, type QrErrorCorrectionLevel } from './checkout-qr';
import { resolveCheckoutAmount } from './checkout-amount';
import { PaymentMethodLogo, PaymentMethodName } from './payment-method-brand';
import { sanitizeCheckoutRedirectUrl } from './checkout-redirect';
import { isQrisPaymentMethod } from './payment-method-labels';
import { currentCgsOrigin } from './cgs-url';
import { useThemePreference } from './theme';
import ThemeToggle from './ThemeToggle';

interface PaymentInstructions {
  provider: 'trakteer';
  gateway?: 'xendit' | 'midtrans' | null;
  payment_method: string;
  payment_method_label: string;
  payment_method_group?: string;
  units: number;
  unit_price: number;
  requested_amount: number;
  amount: number;
  total_price: number | null;
  estimated_fee: number | null;
  qr_amount?: number | null;
  checkout_url: string | null;
  qr_string: string | null;
}

interface CheckoutInfo {
  payment_id: string;
  application_id: string;
  order_id: string;
  reference_code: string;
  amount: number;
  requested_amount: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED' | 'FAILED' | string;
  expires_at: string;
  paid_at: string | null;
  return_url: string | null;
  payment_instructions: PaymentInstructions | null;
  provider_checkout_ready: boolean;
  provider: string;
  description: string | null;
  application_name: string;
  application_icon_url: string | null;
  environment?: 'live' | 'sandbox';
  test_mode?: boolean;
}

function gatewayLabel(gateway: PaymentInstructions['gateway']) {
  if (gateway === 'xendit') return 'Xendit';
  if (gateway === 'midtrans') return 'Midtrans';
  return null;
}

function closedPaymentStatusLabel(status: string): string {
  if (status === 'EXPIRED') return 'Waktu pembayaran berakhir';
  if (status === 'CANCELLED') return 'Pembayaran dibatalkan';
  if (status === 'FAILED') return 'Pembayaran gagal';
  return 'Pembayaran tidak tersedia';
}

function formatCurrency(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString('id-ID')}`;
  }
}

function formatDate(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const ModernQrCanvas = forwardRef<HTMLCanvasElement, {
  value: string;
  size: number;
  level: QrErrorCorrectionLevel;
  title: string;
}>(function ModernQrCanvas({ value, size, level, title }, forwardedRef) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const matrix = useMemo(() => createQrModuleMatrix(value, level), [value, level]);
  const setCanvasRef = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    if (typeof forwardedRef === 'function') forwardedRef(canvas);
    else if (forwardedRef) forwardedRef.current = canvas;
  }, [forwardedRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    drawModernQr(context, matrix, size);
  }, [matrix, size]);

  return <canvas ref={setCanvasRef} width={size} height={size} role="img" aria-label={title} title={title} />;
});

function applicationInitials(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => [...part][0]?.toUpperCase() ?? '').join('') || 'APP';
}

export default function Checkout() {
  const [theme, setTheme] = useThemePreference();
  const currentHost = new URL(currentCgsOrigin(window.location.origin)).host;
  const token = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) || '');
  const [info, setInfo] = useState<CheckoutInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sandboxAction, setSandboxAction] = useState<'PAID' | 'FAILED' | 'EXPIRED' | ''>('');
  const [sandboxActionError, setSandboxActionError] = useState('');
  const [sandboxActionMessage, setSandboxActionMessage] = useState('');
  const [checkedAt, setCheckedAt] = useState('');
  const [failedApplicationIconUrl, setFailedApplicationIconUrl] = useState('');
  const [qrDownloadError, setQrDownloadError] = useState('');
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrisCenterLogoRef = useRef<HTMLImageElement | null>(null);
  const brandLockupRef = useRef<HTMLImageElement | null>(null);

  const refresh = useCallback(async () => {
    if (!token) {
      setError('Tautan pembayaran tidak valid.');
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`/api/v1/checkout/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const payload = await response.json() as CheckoutInfo;
      if (!response.ok) throw new Error('Pembayaran tidak ditemukan atau tidak lagi tersedia.');
      setInfo(payload);
      setError('');
      setCheckedAt(new Date().toISOString());
    } catch {
      setError('Informasi pembayaran belum dapat dimuat. Silakan muat ulang halaman.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const isPaid = info?.status === 'PAID';
  const isPending = info?.status === 'PENDING';
  const isSandboxCheckout = info?.environment === 'sandbox' || info?.test_mode === true;
  const instructions = info?.payment_instructions;
  const isPublicSupportCheckout = info?.application_id === 'app_support_developers';
  const isQrisMethod = Boolean(instructions && isQrisPaymentMethod({ id: instructions.payment_method, label: instructions.payment_method_label }));
  const displayPaymentMethodLabel = instructions
    ? isPublicSupportCheckout && isQrisMethod ? 'QRIS' : instructions.payment_method_label
    : 'Pembayaran';
  const checkoutRedirectUrl = instructions?.checkout_url
    ? sanitizeCheckoutRedirectUrl(instructions.checkout_url)
    : null;
  // Public Support intentionally stays native: only inline QR payloads are
  // rendered here. Hosted Snap/redirect URLs are never embedded or opened.
  const genericGatewayUrl = isPublicSupportCheckout ? null : checkoutRedirectUrl;
  const providerCheckoutMode = instructions?.qr_string
    ? 'qr'
    : genericGatewayUrl
      ? 'gateway'
      : null;
  const applicationIconUrl = info?.application_icon_url ?? null;
  const showApplicationIcon = Boolean(applicationIconUrl && applicationIconUrl !== failedApplicationIconUrl);
  const amountDisplay = resolveCheckoutAmount(instructions, info?.amount ?? 0, {
    useTotalPriceEstimate: !isPublicSupportCheckout || Boolean(instructions?.qr_string),
  });
  const displayedAmount = amountDisplay.amount;
  const amountDisplayLabel = isPublicSupportCheckout ? 'Nominal dukungan' : amountDisplay.label;

  async function simulateSandboxOutcome(outcome: 'PAID' | 'FAILED' | 'EXPIRED') {
    if (!isSandboxCheckout || !token || sandboxAction) return;
    setSandboxAction(outcome);
    setSandboxActionError('');
    setSandboxActionMessage('');
    try {
      const response = await fetch(`/api/v1/sandbox/checkout/${encodeURIComponent(token)}/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outcome }),
      });
      const payload = await response.json().catch(() => ({})) as {
        status?: string;
        webhook_queued?: boolean;
        error?: { message?: string };
      };
      if (!response.ok) throw new Error(payload.error?.message || 'Hasil simulasi tidak dapat disimpan.');
      await refresh();
      setSandboxActionMessage(outcome === 'PAID'
        ? payload.webhook_queued
          ? 'Pembayaran uji berhasil. Callback sandbox sedang dikirim ke backend uji.'
          : 'Status uji berhasil. Callback tidak dikirim karena URL callback sandbox belum diatur.'
        : `Status uji diperbarui menjadi ${payload.status || outcome}.`);
    } catch (err) {
      setSandboxActionError(err instanceof Error ? err.message : 'Simulasi gagal. Muat ulang halaman lalu coba lagi.');
    } finally {
      setSandboxAction('');
    }
  }

  async function downloadPaymentQr() {
    const qrCanvas = qrCanvasRef.current;
    if (!qrCanvas || !qrCanvas.width || !qrCanvas.height) {
      setQrDownloadError('Kode QR belum siap diunduh.');
      return;
    }

    const qrisCenterLogo = isQrisMethod ? qrisCenterLogoRef.current : null;
    const brandLockup = brandLockupRef.current;

    try {
      if (!brandLockup) throw new Error('Zevo Pay wordmark unavailable');
      await brandLockup.decode();
      if (!brandLockup.naturalWidth || !brandLockup.naturalHeight) throw new Error('Zevo Pay wordmark unavailable');
      if (isQrisMethod) {
        if (!qrisCenterLogo) throw new Error('QRIS logo unavailable');
        await qrisCenterLogo.decode();
        if (!qrisCenterLogo.naturalWidth || !qrisCenterLogo.naturalHeight) throw new Error('QRIS logo unavailable');
      }
      const brandedCanvas = document.createElement('canvas');
      brandedCanvas.width = BRANDED_QR_EXPORT_SIZE.width;
      brandedCanvas.height = BRANDED_QR_EXPORT_SIZE.height;
      const context = brandedCanvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      drawBrandedQrDownload(context, qrCanvas, qrisCenterLogo, currentHost, brandLockup);


      const link = document.createElement('a');
      link.href = brandedCanvas.toDataURL('image/png');
      link.download = createQrDownloadFilename(info?.reference_code);
      document.body.append(link);
      link.click();
      link.remove();
      setQrDownloadError('');
    } catch {
      setQrDownloadError('Kode QR gagal diunduh. Coba lagi atau simpan gambar dari layar.');
    }
  }

  return <main className="checkout-page" data-theme={theme} data-mode={isSandboxCheckout ? 'sandbox' : 'live'}>
    <header className="checkout-header">
      <div className="checkout-header-brand">
        <a className="checkout-brand" href="/cgs_payment_hub.html" aria-label="Beranda Zevo Pay — Scan, Bayar, Selesai">
          <img ref={brandLockupRef} className="checkout-brand-wordmark" src={theme === 'dark' ? '/zevo-wordmark-dark.png' : '/zevo-wordmark.png'} alt="Zevo Pay · Scan • Bayar • Selesai" />
        </a>
      </div>
      <div className="checkout-header-actions">
        <ThemeToggle theme={theme} onToggle={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} />
        <span className="checkout-hub-badge"><ShieldCheck size={16} /> PAYMENT HUB</span>
      </div>
    </header>
    <section className="checkout-card">
      <div className="checkout-topline">
        <span>{currentHost.toUpperCase()}</span>
        <span className="checkout-topline-badge">{isSandboxCheckout
          ? <><ShieldCheck size={13} />MODE UJI · TANPA UANG NYATA</>
          : info ? <><LockKeyhole size={13} />PEMBAYARAN AMAN</>
            : <><ShieldCheck size={13} />MEMUAT CHECKOUT</>}</span>
      </div>
      {loading && !info ? <div className="checkout-loading"><RefreshCw size={19} className="spin" /><span>Memuat informasi pembayaran…</span></div>
        : error && !info ? <div className="checkout-error"><AlertTriangle size={20} /><strong>Pembayaran tidak tersedia</strong><span>{error}</span></div>
          : info ? <>
            <div className="checkout-merchant">
              <div className={`merchant-logo ${showApplicationIcon ? 'merchant-logo--image' : ''} ${applicationIconUrl === '/zevo-mark.svg' ? 'merchant-logo--zevo' : ''}`} aria-hidden="true">
                {showApplicationIcon && applicationIconUrl
                  ? <img src={applicationIconUrl} alt="" decoding="async" onError={() => setFailedApplicationIconUrl(applicationIconUrl)} />
                  : <span>{applicationInitials(info.application_name)}</span>}
              </div>
              <div><span>PEMBAYARAN UNTUK</span><strong>{isPublicSupportCheckout ? 'Dukungan @lanteraku' : info.application_name}</strong></div>
            </div>
            {isSandboxCheckout && <div className="checkout-sandbox-banner"><ShieldCheck size={17} /><div><strong>Mode uji — tidak ada uang sungguhan</strong><span>Pembayaran ini hanya simulasi untuk menguji integrasi. Tidak ada penyedia pembayaran atau penagihan yang digunakan.</span></div></div>}
            <div className="checkout-amount">
              <span>{amountDisplayLabel}</span>
              <strong>{formatCurrency(displayedAmount, info.currency)}</strong>
              <small>{instructions
                ? `${displayPaymentMethodLabel} · ${instructions.qr_string
                  ? 'pindai kode QR untuk membayar'
                  : providerCheckoutMode === 'gateway'
                    ? 'lanjutkan ke halaman pembayaran'
                    : 'ikuti petunjuk pembayaran'}`
                : isPublicSupportCheckout ? 'Dukungan melalui Trakteer untuk @lanteraku' : info.description || 'Pembayaran melalui Zevo Pay'}</small>
            </div>
            {(!isPending || providerCheckoutMode !== 'qr') && <div className={`checkout-status ${isPaid ? 'checkout-status--paid' : isPending ? 'checkout-status--pending' : 'checkout-status--closed'}`}>
              {isPaid ? <CheckCircle2 size={20} /> : isPending ? <Clock3 size={20} /> : <AlertTriangle size={20} />}
              <div>
                <strong>{isPaid
                  ? isSandboxCheckout ? 'Simulasi berhasil' : 'Pembayaran berhasil dikonfirmasi'
                  : isPending ? isSandboxCheckout ? 'Menunggu hasil simulasi' : 'Menunggu pembayaran'
                    : isSandboxCheckout
                      ? info.status === 'EXPIRED' ? 'Simulasi kedaluwarsa' : `Simulasi ${closedPaymentStatusLabel(info.status).toLowerCase()}`
                      : closedPaymentStatusLabel(info.status)}</strong>
                <span>{isPaid
                  ? isSandboxCheckout ? `Status uji diperbarui pada ${formatDate(info.paid_at)}.` : `Pembayaran dikonfirmasi pada ${formatDate(info.paid_at)}.`
                  : isPending
                    ? isSandboxCheckout ? 'Pilih hasil simulasi di bawah untuk menguji alur aplikasi Anda.' : 'Status akan diperbarui otomatis setelah pembayaran dikonfirmasi.'
                    : isSandboxCheckout ? 'Simulasi ini sudah selesai dan tidak dapat diubah.' : 'Pembayaran ini sudah tidak dapat dilanjutkan.'}</span>
              </div>
            </div>}
            {isSandboxCheckout && isPending && <div className="checkout-sandbox-controls" aria-busy={Boolean(sandboxAction)}>
              <strong>Uji hasil pembayaran</strong>
              <p>Pilih hasil simulasi untuk menguji respons backend. Pilihan ini tidak memproses transaksi sungguhan.</p>
              <div className="checkout-sandbox-actions">
                <button className="button button--primary" type="button" onClick={() => void simulateSandboxOutcome('PAID')} disabled={Boolean(sandboxAction)}>
                  {sandboxAction === 'PAID' ? <RefreshCw size={14} className="spin" /> : <CheckCircle2 size={14} />}{sandboxAction === 'PAID' ? 'Memproses…' : 'Simulasikan berhasil'}
                </button>
                <button className="button button--secondary" type="button" onClick={() => void simulateSandboxOutcome('FAILED')} disabled={Boolean(sandboxAction)}>
                  {sandboxAction === 'FAILED' ? <RefreshCw size={14} className="spin" /> : <AlertTriangle size={14} />}{sandboxAction === 'FAILED' ? 'Memproses…' : 'Simulasikan gagal'}
                </button>
                <button className="button button--secondary" type="button" onClick={() => void simulateSandboxOutcome('EXPIRED')} disabled={Boolean(sandboxAction)}>
                  {sandboxAction === 'EXPIRED' ? <RefreshCw size={14} className="spin" /> : <Clock3 size={14} />}{sandboxAction === 'EXPIRED' ? 'Memproses…' : 'Simulasikan kedaluwarsa'}
                </button>
              </div>
              {sandboxActionError && <p className="checkout-sandbox-error" role="alert">{sandboxActionError}</p>}
            </div>}
            {isSandboxCheckout && sandboxActionMessage && <p className="checkout-sandbox-error" role="status">{sandboxActionMessage}</p>}
            {isPending && !isSandboxCheckout && <div className="provider-notice">
              <div className="notice-icon"><LockKeyhole size={17} /></div>
              <div>
                <strong>{providerCheckoutMode === 'qr'
                  ? isQrisMethod ? 'QRIS siap digunakan' : 'Kode QR siap digunakan'
                  : providerCheckoutMode === 'gateway'
                    ? 'Pembayaran tersedia'
                    : 'Petunjuk pembayaran belum tersedia'}</strong>
                <p>{providerCheckoutMode === 'qr'
                  ? `${isQrisMethod ? 'Pindai kode QRIS dengan aplikasi pembayaran Anda.' : 'Pindai kode QR dengan aplikasi pembayaran yang sesuai.'} Status akan diperbarui setelah pembayaran dikonfirmasi.`
                  : providerCheckoutMode === 'gateway'
                    ? 'Lanjutkan pembayaran melalui halaman resmi penyedia. Halaman ini akan tetap terbuka untuk memperbarui status.'
                    : isPublicSupportCheckout
                        ? 'Kode QRIS belum dapat ditampilkan. Silakan kembali ke halaman dukungan dan coba lagi beberapa saat lagi.'
                        : 'Petunjuk pembayaran belum tersedia. Muat ulang halaman atau hubungi pihak aplikasi penerima.'}</p>
              </div>
            </div>}
            {isPending && instructions && <div className="provider-instructions">
              <div className="checkout-methods">
                <div className="checkout-method-row">
                  {!isQrisMethod && <span className="checkout-method-icon checkout-method-icon--brand"><PaymentMethodLogo methodId={instructions.payment_method} label={instructions.payment_method_label} groupLabel={instructions.payment_method_group} className="checkout-method-logo" /></span>}
                  <span className="checkout-method-copy"><small>METODE PEMBAYARAN</small><strong><PaymentMethodName methodId={instructions.payment_method} label={displayPaymentMethodLabel} groupLabel={instructions.payment_method_group} className="checkout-method-name" /></strong></span>
                </div>
                {!isPublicSupportCheckout && gatewayLabel(instructions.gateway) && <div className="checkout-method-row">
                  <span className="checkout-method-icon checkout-method-icon--gateway"><ArrowUpRight size={18} /></span>
                  <span className="checkout-method-copy"><small>PENYEDIA PEMBAYARAN</small><strong>{gatewayLabel(instructions.gateway)}</strong></span>
                </div>}
              </div>
              {amountDisplay.showTrakteerPreview && instructions.estimated_fee !== null && instructions.estimated_fee > 0 &&
                <div className="checkout-fee-note"><CircleHelp size={18} /><span>Perkiraan biaya pembayaran · {formatCurrency(instructions.estimated_fee, info.currency)}</span></div>}
              {instructions.qr_string
                ? <div className="checkout-qr">
                  <div className="checkout-qr-corners" aria-hidden="true">
                    <span className="checkout-qr-corner checkout-qr-corner--top-left" />
                    <span className="checkout-qr-corner checkout-qr-corner--top-right" />
                    <span className="checkout-qr-corner checkout-qr-corner--bottom-left" />
                    <span className="checkout-qr-corner checkout-qr-corner--bottom-right" />
                  </div>
                  <div className="checkout-qr-brand">
                    <img className="checkout-qr-brand-mark" src="/zevo-mark.svg" alt="" /><strong>Zevo Pay</strong>
                  </div>
                  {!isQrisMethod && <div className="checkout-qris-logo checkout-qris-logo--alternate" role="img" aria-label={displayPaymentMethodLabel}>
                    <span><CreditCard size={15} aria-hidden="true" /></span><strong>{displayPaymentMethodLabel}</strong>
                  </div>}
                  <div className="checkout-qr-code">
                    {/* Rounded two-tone modules keep the provider payload intact; the center logo remains a visual-only overlay. */}
                    <ModernQrCanvas ref={qrCanvasRef} value={instructions.qr_string} size={600} level={isQrisMethod ? 'H' : 'M'} title={`Kode QR ${displayPaymentMethodLabel} untuk pembayaran`} />
                    {isQrisMethod && <span className="checkout-qr-center-logo" aria-hidden="true">
                      <img ref={qrisCenterLogoRef} src="/qris-center-logo.webp" alt="" decoding="async" />
                    </span>}
                  </div>
                  <small className="checkout-qr-caption">{isQrisMethod ? 'Pindai kode QRIS dengan aplikasi pembayaran Anda.' : 'Pindai kode menggunakan aplikasi pembayaran yang didukung.'}</small>
                  <div className="checkout-qr-callout" aria-hidden="true"><QrCode size={21} /><strong>SCAN UNTUK BAYAR</strong><ChevronRight size={22} /></div>
                  <button className="button button--secondary checkout-qr-download" type="button" onClick={() => { void downloadPaymentQr(); }}>
                    <Download size={15} /> Unduh QR
                  </button>
                  {qrDownloadError && <small className="checkout-qr-error" role="alert">{qrDownloadError}</small>}
                </div>
                : providerCheckoutMode === 'gateway' && genericGatewayUrl
                    ? <a className="button button--primary provider-pay-link" href={genericGatewayUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                      <ArrowUpRight size={16} /> Lanjutkan ke halaman pembayaran
                    </a>
                    : <p className="provider-total-note">{isPublicSupportCheckout
                      ? 'Kode QRIS belum dapat ditampilkan. Silakan kembali ke halaman dukungan dan coba lagi nanti.'
                      : 'Petunjuk pembayaran belum tersedia. Jangan melanjutkan melalui tautan yang tidak tercantum pada halaman ini.'}</p>}
              {instructions.qr_string && <div className="checkout-payment-tip">
                <CircleHelp size={19} />
                <span>{amountDisplay.source === 'qr'
                  ? isQrisMethod
                    ? 'Nominal pada QRIS menjadi acuan pembayaran. Pastikan jumlah di aplikasi sudah sesuai sebelum membayar.'
                    : `Nominal pada kode QR ${displayPaymentMethodLabel} menjadi acuan. Pastikan jumlah sudah sesuai sebelum membayar.`
                  : 'Pindai kode QR dan periksa jumlah pada aplikasi pembayaran sebelum menyetujui.'}</span>
              </div>}
              {!isPublicSupportCheckout && !instructions.qr_string && instructions.total_price !== null &&
                <small className="provider-total-note">Total ini merupakan perkiraan; ikuti jumlah akhir yang ditampilkan halaman pembayaran sebelum membayar.</small>}
            </div>}
            {isPaid && info.return_url && <div className="checkout-return">
              <a className="button button--primary" href={info.return_url} rel="noreferrer"><ArrowUpRight size={15} /> Kembali ke aplikasi</a>
            </div>}
            <div className="checkout-details">
              <div><span className="checkout-detail-label"><FileText size={16} /> Kode referensi</span><code>{info.reference_code}</code></div>
              <div><span className="checkout-detail-label"><ShoppingCart size={16} /> Nomor transaksi</span><code>{info.order_id}</code></div>
              <div><span className="checkout-detail-label"><CalendarDays size={16} /> Kedaluwarsa</span><span>{formatDate(info.expires_at)}</span></div>
            </div>
            {error && <p className="checkout-inline-error"><AlertTriangle size={14} /> {error}</p>}
            <div className="checkout-footer">
              <span><ShieldCheck size={14} /> Status pembayaran diperbarui setelah konfirmasi diterima dari penyedia pembayaran.</span>
              <button className="button button--secondary" onClick={() => { setLoading(true); void refresh(); }} disabled={loading}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} /> Perbarui status
              </button>
            </div>
            {checkedAt && <div className="checkout-checked">Terakhir diperbarui {formatDate(checkedAt)}</div>}
          </> : null}
    </section>
    <footer className="checkout-legal"><span>{currentHost}</span><span>POWERED BY ZEVO PAY</span><span>Nomor referensi bukan bukti keberhasilan pembayaran</span></footer>
  </main>;
}
