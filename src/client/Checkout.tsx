import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { AlertTriangle, ArrowUpRight, CalendarDays, CheckCircle2, CircleHelp, Clock3, CreditCard, Download, FileText, LockKeyhole, QrCode, RefreshCw, ShieldCheck, ShoppingCart } from 'lucide-react';
import { resolveCheckoutAmount } from './checkout-amount';
import { PaymentMethodLogo } from './payment-method-brand';
import { sanitizeCheckoutRedirectUrl } from './checkout-redirect';
import { isQrisPaymentMethod } from './payment-method-labels';
import { loadMidtransSnap, type MidtransSnapCheckout } from './midtrans-snap';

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
  midtrans_snap?: MidtransSnapCheckout | null;
  provider_checkout_ready: boolean;
  provider: string;
  description: string | null;
  application_name: string;
  application_icon_url: string | null;
}

function gatewayLabel(gateway: PaymentInstructions['gateway']) {
  if (gateway === 'xendit') return 'Xendit';
  if (gateway === 'midtrans') return 'Midtrans';
  return null;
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

function applicationInitials(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => [...part][0]?.toUpperCase() ?? '').join('') || 'APP';
}

export default function Checkout() {
  const token = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) || '');
  const [info, setInfo] = useState<CheckoutInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState('');
  const [snapReady, setSnapReady] = useState(false);
  const [snapLoadError, setSnapLoadError] = useState('');
  const [snapNotice, setSnapNotice] = useState('');
  const [failedApplicationIconUrl, setFailedApplicationIconUrl] = useState('');
  const [qrDownloadError, setQrDownloadError] = useState('');
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const refresh = useCallback(async () => {
    if (!token) {
      setError('Token checkout tidak ditemukan.');
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`/api/v1/checkout/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const payload = await response.json() as CheckoutInfo | { error?: { message?: string } };
      if (!response.ok) throw new Error(('error' in payload && payload.error?.message) || 'Checkout tidak ditemukan.');
      setInfo(payload as CheckoutInfo);
      setError('');
      setCheckedAt(new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat checkout.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const snapCheckout = info?.midtrans_snap;
    if (!snapCheckout) {
      setSnapReady(false);
      setSnapLoadError('');
      return;
    }

    let active = true;
    setSnapReady(false);
    setSnapLoadError('');
    void loadMidtransSnap(snapCheckout)
      .then(() => { if (active) setSnapReady(true); })
      .catch(() => {
        if (active) setSnapLoadError('Popup Midtrans tidak dapat dimuat. Anda masih bisa membuka halaman Snap secara aman.');
      });
    return () => { active = false; };
  }, [info?.midtrans_snap?.client_key, info?.midtrans_snap?.environment, info?.midtrans_snap?.token]);

  const isPaid = info?.status === 'PAID';
  const isPending = info?.status === 'PENDING';
  const instructions = info?.payment_instructions;
  const isPublicSupportCheckout = info?.application_id === 'app_support_developers';
  const isQrisMethod = Boolean(instructions && isQrisPaymentMethod({ id: instructions.payment_method, label: instructions.payment_method_label }));
  const checkoutRedirectUrl = instructions?.checkout_url
    ? sanitizeCheckoutRedirectUrl(instructions.checkout_url, isPublicSupportCheckout)
    : null;
  const providerCheckoutMode = instructions?.qr_string
    ? 'qr'
    : info?.midtrans_snap
      ? 'snap'
      : checkoutRedirectUrl
        ? 'gateway'
        : null;
  const applicationIconUrl = info?.application_icon_url ?? null;
  const showApplicationIcon = Boolean(applicationIconUrl && applicationIconUrl !== failedApplicationIconUrl);
  const amountDisplay = resolveCheckoutAmount(instructions, info?.amount ?? 0);
  const displayedAmount = amountDisplay.amount;

  function openMidtransSnap() {
    const snapCheckout = info?.midtrans_snap;
    const snap = window.snap;
    if (!snapCheckout || !snap?.pay) {
      setSnapLoadError('Snap belum siap. Coba beberapa saat lagi atau gunakan tautan cadangan.');
      return;
    }

    setSnapNotice('');
    setSnapLoadError('');
    try {
      snap.pay(snapCheckout.token, {
        onSuccess: () => {
          setSnapNotice('Midtrans menerima pembayaran. CGS menunggu konfirmasi webhook Trakteer sebelum menandai lunas.');
          void refresh();
        },
        onPending: () => {
          setSnapNotice('Instruksi pembayaran tampil di popup Midtrans. Status akan diperbarui setelah webhook terverifikasi.');
          void refresh();
        },
        onError: () => {
          setSnapNotice('Midtrans melaporkan kendala. Periksa instruksi di popup atau coba lagi.');
          void refresh();
        },
        onClose: () => {
          setSnapNotice('Popup ditutup. Status pembayaran tetap menunggu konfirmasi webhook.');
          void refresh();
        },
      });
    } catch {
      setSnapLoadError('Popup Midtrans gagal dibuka. Gunakan tautan cadangan jika diperlukan.');
    }
  }

  function downloadPaymentQr() {
    const qrCanvas = qrCanvasRef.current;
    if (!qrCanvas || !qrCanvas.width || !qrCanvas.height) {
      setQrDownloadError('Kode QR belum siap diunduh.');
      return;
    }

    const paymentMethodLabel = instructions?.payment_method_label || 'pembayaran';

    try {
      const scale = 2;
      const padding = 40;
      const qrSize = Math.min(qrCanvas.width, qrCanvas.height) * scale;
      const brandTextHeight = 96;
      const captionHeight = 38;
      const gapBeforeQr = 14;
      const gapAfterQr = 18;
      const width = qrSize + padding * 2;
      const height = padding * 2 + brandTextHeight + gapBeforeQr + qrSize + gapAfterQr + captionHeight;
      const brandedCanvas = document.createElement('canvas');
      brandedCanvas.width = width;
      brandedCanvas.height = height;
      const context = brandedCanvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');

      const brandText = 'BRIDGE CGSPAY';
      const maxBrandTextWidth = qrSize - 20;
      const baseFontSize = Math.min(82, qrSize * .14);
      context.font = `800 ${baseFontSize}px Arial, sans-serif`;
      const naturalBrandTextWidth = context.measureText(brandText).width;
      const brandFontSize = baseFontSize * Math.min(1, maxBrandTextWidth / naturalBrandTextWidth);
      context.font = `800 ${brandFontSize}px Arial, sans-serif`;
      const brandTextWidth = context.measureText(brandText).width;
      const brandGradient = context.createLinearGradient((width - brandTextWidth) / 2, 0, (width + brandTextWidth) / 2, 0);
      brandGradient.addColorStop(0, '#6ce5ff');
      brandGradient.addColorStop(.48, '#f2fdff');
      brandGradient.addColorStop(1, '#43e5d2');
      context.fillStyle = brandGradient;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      let y = padding;
      // Glowing text replaces the logo in the download and has no backing panel.
      context.shadowColor = 'rgba(34, 211, 238, .85)';
      context.shadowBlur = 14;
      context.fillText(brandText, width / 2, y + brandTextHeight / 2);
      context.shadowColor = 'rgba(14, 165, 233, .5)';
      context.shadowBlur = 26;
      context.fillText(brandText, width / 2, y + brandTextHeight / 2);
      context.shadowBlur = 0;
      y += brandTextHeight + gapBeforeQr;

      const qrX = (width - qrSize) / 2;
      context.fillStyle = '#ffffff';
      context.fillRect(qrX - 10, y - 10, qrSize + 20, qrSize + 20);
      // Copy the provider QR canvas unchanged; the glowing text remains outside its matrix.
      context.imageSmoothingEnabled = false;
      context.drawImage(qrCanvas, qrX, y, qrSize, qrSize);
      context.imageSmoothingEnabled = true;
      y += qrSize + gapAfterQr;

      context.font = '500 18px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#c0d4e3';
      const downloadCaption = isQrisMethod ? 'Scan QRIS untuk membayar' : `Scan ${paymentMethodLabel} untuk membayar`;
      context.fillText(downloadCaption, width / 2, y + captionHeight / 2, width - padding * 2);

      context.lineWidth = 5;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.strokeStyle = '#22c9ee';
      context.shadowColor = 'rgba(34, 201, 238, .65)';
      context.shadowBlur = 9;
      const inset = 11;
      const corner = 34;
      context.beginPath();
      context.moveTo(inset, inset + corner); context.lineTo(inset, inset); context.lineTo(inset + corner, inset);
      context.moveTo(width - inset - corner, inset); context.lineTo(width - inset, inset); context.lineTo(width - inset, inset + corner);
      context.moveTo(inset, height - inset - corner); context.lineTo(inset, height - inset); context.lineTo(inset + corner, height - inset);
      context.moveTo(width - inset - corner, height - inset); context.lineTo(width - inset, height - inset); context.lineTo(width - inset, height - inset - corner);
      context.stroke();
      context.shadowBlur = 0;

      const safeReference = info?.reference_code.replace(/[^a-zA-Z0-9_-]/g, '-') || 'payment';
      const safeMethod = instructions?.payment_method.replace(/[^a-zA-Z0-9_-]/g, '-') || 'qr';
      const link = document.createElement('a');
      link.href = brandedCanvas.toDataURL('image/png');
      link.download = `bridge-cgspay-${safeReference}-${safeMethod}.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setQrDownloadError('');
    } catch {
      setQrDownloadError('Kode QR gagal diunduh. Coba lagi atau simpan gambar dari layar.');
    }
  }

  return <main className="checkout-page">
    <header className="checkout-header">
      <div className="checkout-header-brand">
        <a className="checkout-brand" href="/cgs_payment_hub.html" aria-label="Bridge CGS Pay Payment Hub">
          <span className="checkout-brand-wordmark" aria-hidden="true"><span>BRIDGE</span><strong>CGSPAY</strong></span>
        </a>
        <div className="checkout-header-tagline" aria-label="One bridge. Many payments.">
          <span>ONE BRIDGE.</span><strong>MANY PAYMENTS.</strong>
        </div>
      </div>
      <span className="checkout-secure"><LockKeyhole size={14} /> SECURE CHECKOUT</span>
    </header>
    <section className="checkout-card">
      <div className="checkout-topline">
        <span>PAY.CGS.MY.ID</span>
        <span className="checkout-topline-badge"><ShieldCheck size={13} /> CGS CHECKOUT</span>
      </div>
      {loading && !info ? <div className="checkout-loading"><RefreshCw size={19} className="spin" /><span>Memuat detail checkout…</span></div>
        : error && !info ? <div className="checkout-error"><AlertTriangle size={20} /><strong>Checkout tidak tersedia</strong><span>{error}</span></div>
          : info ? <>
            <div className="checkout-merchant">
              <div className={`merchant-logo ${showApplicationIcon ? 'merchant-logo--image' : ''} ${applicationIconUrl === '/bridge-cgspay-logo.png' ? 'merchant-logo--bridge' : ''}`} aria-hidden="true">
                {showApplicationIcon && applicationIconUrl
                  ? <img src={applicationIconUrl} alt="" decoding="async" onError={() => setFailedApplicationIconUrl(applicationIconUrl)} />
                  : <span>{applicationInitials(info.application_name)}</span>}
              </div>
              <div><span>PEMBAYARAN UNTUK</span><strong>{info.application_name}</strong></div>
            </div>
            <div className="checkout-amount">
              <span>{amountDisplay.label}</span>
              <strong>{formatCurrency(displayedAmount, info.currency)}</strong>
              <small>{instructions
                ? `${instructions.payment_method_label} · ${instructions.qr_string
                  ? 'nominal akhir terlihat setelah scan'
                  : providerCheckoutMode === 'snap'
                    ? 'popup Midtrans di halaman CGS'
                    : providerCheckoutMode === 'gateway'
                      ? `lanjutkan melalui ${gatewayLabel(instructions.gateway) || 'provider'} terverifikasi`
                      : 'ikuti instruksi pembayaran'}`
                : info.description || 'Pembayaran melalui BRIDGE CGS PAY'}</small>
            </div>
            {(!isPending || providerCheckoutMode !== 'qr') && <div className={`checkout-status ${isPaid ? 'checkout-status--paid' : isPending ? 'checkout-status--pending' : 'checkout-status--closed'}`}>
              {isPaid ? <CheckCircle2 size={20} /> : isPending ? <Clock3 size={20} /> : <AlertTriangle size={20} />}
              <div>
                <strong>{isPaid ? 'Pembayaran terverifikasi' : isPending ? 'Menunggu konfirmasi pembayaran' : `Checkout ${info.status.toLowerCase()}`}</strong>
                <span>{isPaid
                  ? `PAID diverifikasi ${formatDate(info.paid_at)}.`
                  : isPending
                    ? 'Status diperbarui otomatis setelah pembayaran terkonfirmasi dan detail transaksi cocok.'
                    : 'Order ini tidak lagi menerima pembayaran.'}</span>
              </div>
            </div>}
            {isPending && <div className="provider-notice">
              <div className="notice-icon"><LockKeyhole size={17} /></div>
              <div>
                <strong>{providerCheckoutMode === 'qr'
                  ? 'Instruksi pembayaran tersedia'
                  : providerCheckoutMode === 'snap'
                    ? 'Popup Midtrans tersedia'
                    : providerCheckoutMode === 'gateway'
                      ? 'Checkout gateway tersedia'
                      : 'Instruksi pembayaran belum tersedia'}</strong>
                <p>{providerCheckoutMode === 'qr'
                  ? 'Scan QR dari aplikasi pembayaran yang didukung. Anda tetap di halaman BRIDGE CGS PAY; status diperbarui otomatis setelah pembayaran terverifikasi.'
                  : providerCheckoutMode === 'snap'
                    ? 'Pembayaran dibuka melalui Snap resmi di atas halaman CGS. Tutup popup kapan saja; status PAID tetap hanya ditetapkan setelah webhook Trakteer terautentikasi.'
                    : providerCheckoutMode === 'gateway'
                      ? isPublicSupportCheckout
                        ? 'Lanjutkan hanya melalui URL HTTPS Xendit/Midtrans atau halaman status Trakteer yang sudah divalidasi. Checkout CGS tetap terbuka; redirect tidak menandai lunas dan status PAID hanya berasal dari webhook terautentikasi.'
                        : 'Lanjutkan melalui halaman gateway terverifikasi yang dibuka di tab baru. Checkout CGS tetap terbuka untuk memeriksa status; status PAID hanya berasal dari webhook terautentikasi.'
                      : isPublicSupportCheckout
                        ? 'QR atau tujuan pembayaran terverifikasi untuk metode ini belum tersedia. Tidak ada tautan arbitrer yang ditampilkan; silakan kembali dan pilih metode lain.'
                        : 'Sesi pembayaran belum siap ditampilkan di checkout CGS. Segarkan halaman atau hubungi aplikasi penerima.'}</p>
              </div>
            </div>}
            {isPending && instructions && <div className="provider-instructions">
              <div className="checkout-methods">
                <div className="checkout-method-row">
                  <span className="checkout-method-icon checkout-method-icon--brand"><PaymentMethodLogo methodId={instructions.payment_method} label={instructions.payment_method_label} groupLabel={instructions.payment_method_group} className="checkout-method-logo" /></span>
                  <span className="checkout-method-copy"><small>METODE PEMBAYARAN</small><strong>{instructions.payment_method_label}</strong></span>
                </div>
                {gatewayLabel(instructions.gateway) && <div className="checkout-method-row">
                  <span className="checkout-method-icon checkout-method-icon--gateway">{isPublicSupportCheckout ? <ShieldCheck size={17} /> : <ArrowUpRight size={18} />}</span>
                  <span className="checkout-method-copy"><small>GATEWAY PEMBAYARAN</small><strong>{gatewayLabel(instructions.gateway)}</strong></span>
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
                    <img src="/bridge-cgspay-wordmark-glow.webp" alt="BRIDGE CGS PAY" />
                  </div>
                  <div className={`checkout-qris-logo ${isQrisMethod ? 'checkout-qris-logo--qris' : 'checkout-qris-logo--alternate'}`} role="img" aria-label={instructions.payment_method_label}>
                    <span>{isQrisMethod ? <QrCode size={16} aria-hidden="true" /> : <CreditCard size={15} aria-hidden="true" />}</span><strong>{instructions.payment_method_label}</strong>
                  </div>
                  <div className="checkout-qr-code">
                    {/* Keep the provider payload unmodified; branding stays outside the QR matrix. */}
                    <QRCodeCanvas ref={qrCanvasRef} value={instructions.qr_string} size={300} level="M" includeMargin title={`Kode QR ${instructions.payment_method_label} untuk pembayaran`} />
                  </div>
                  <small className="checkout-qr-caption">Scan QR menggunakan aplikasi pembayaran yang didukung.</small>
                  <button className="button button--secondary checkout-qr-download" type="button" onClick={downloadPaymentQr}>
                    <Download size={15} /> Unduh QR
                  </button>
                  {qrDownloadError && <small className="checkout-qr-error" role="alert">{qrDownloadError}</small>}
                </div>
                : providerCheckoutMode === 'snap' && info.midtrans_snap
                  ? <div className="checkout-snap-actions">
                    <button className="button button--primary provider-pay-link" type="button" onClick={openMidtransSnap} disabled={!snapReady}>
                      <CreditCard size={16} /> {snapReady ? 'Bayar dengan Snap Midtrans' : 'Menyiapkan popup Midtrans…'}
                    </button>
                    {snapLoadError && <p className="provider-total-note" role="alert">{snapLoadError}</p>}
                    {snapNotice && <p className="checkout-snap-notice" role="status">{snapNotice}</p>}
                    {checkoutRedirectUrl && <a className="checkout-snap-fallback" href={checkoutRedirectUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                      Jika popup tidak terbuka, buka checkout Snap di tab baru <ArrowUpRight size={13} />
                    </a>}
                  </div>
                  : providerCheckoutMode === 'gateway' && checkoutRedirectUrl
                    ? <a className="button button--primary provider-pay-link" href={checkoutRedirectUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                      <ArrowUpRight size={16} /> Lanjutkan via {isPublicSupportCheckout ? instructions.payment_method_label : gatewayLabel(instructions.gateway) || 'gateway pembayaran'}
                    </a>
                    : <p className="provider-total-note">{isPublicSupportCheckout
                      ? 'QR atau tujuan pembayaran HTTPS terverifikasi belum tersedia. Tidak ada URL arbitrer yang ditampilkan.'
                      : 'Instruksi QR atau tautan gateway terverifikasi belum tersedia. Jangan membayar melalui tautan yang tidak tercantum di halaman ini.'}</p>}
              {instructions.qr_string && <div className="checkout-payment-tip">
                <CircleHelp size={19} />
                <span>{amountDisplay.source === 'qr'
                  ? isQrisMethod
                    ? 'Nominal pada QRIS menjadi acuan pembayaran. Periksa instruksi akhir di aplikasi sebelum konfirmasi.'
                    : `Nominal tertanam pada QR ${instructions.payment_method_label} menjadi acuan. Periksa jumlah sebelum konfirmasi.`
                  : 'Scan QR dan periksa jumlah yang ditampilkan di aplikasi pembayaran sebelum menyetujui.'}</span>
              </div>}
              {!isPublicSupportCheckout && !instructions.qr_string && instructions.total_price !== null &&
                <small className="provider-total-note">Total ini merupakan perkiraan; ikuti jumlah akhir yang ditampilkan halaman pembayaran sebelum membayar.</small>}
            </div>}
            {isPaid && info.return_url && <div className="checkout-return">
              <a className="button button--primary" href={info.return_url} rel="noreferrer"><ArrowUpRight size={15} /> Kembali ke aplikasi</a>
            </div>}
            <div className="checkout-details">
              <div><span className="checkout-detail-label"><FileText size={16} /> Kode referensi</span><code>{info.reference_code}</code></div>
              <div><span className="checkout-detail-label"><ShoppingCart size={16} /> Order</span><code>{info.order_id}</code></div>
              <div><span className="checkout-detail-label"><CalendarDays size={16} /> Kedaluwarsa</span><span>{formatDate(info.expires_at)}</span></div>
            </div>
            {error && <p className="checkout-inline-error"><AlertTriangle size={14} /> {error}</p>}
            <div className="checkout-footer">
              <span><ShieldCheck size={14} /> Status lunas hanya ditetapkan setelah notifikasi pembayaran terverifikasi dan seluruh detail transaksi cocok.</span>
              <button className="button button--secondary" onClick={() => { setLoading(true); void refresh(); }} disabled={loading}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} /> Perbarui status
              </button>
            </div>
            {checkedAt && <div className="checkout-checked">Terakhir diperiksa {formatDate(checkedAt)}</div>}
          </> : null}
    </section>
    <footer className="checkout-legal"><span>BRIDGE CGS PAY</span><span>Secure · Reliable · Connected</span><span>Order ID tidak membuktikan pembayaran</span></footer>
  </main>;
}
