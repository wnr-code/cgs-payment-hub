import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { AlertTriangle, ArrowUpRight, CalendarDays, CheckCircle2, CircleHelp, Clock3, CreditCard, Download, FileText, LockKeyhole, QrCode, RefreshCw, ShieldCheck, ShoppingCart } from 'lucide-react';
import { resolveCheckoutAmount } from './checkout-amount';

interface PaymentInstructions {
  provider: 'trakteer';
  gateway?: 'xendit' | 'midtrans' | null;
  payment_method: string;
  payment_method_label: string;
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
  const [failedApplicationIconUrl, setFailedApplicationIconUrl] = useState('');
  const [qrDownloadError, setQrDownloadError] = useState('');
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrDownloadLogoRef = useRef<HTMLImageElement | null>(null);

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

  const isPaid = info?.status === 'PAID';
  const isPending = info?.status === 'PENDING';
  const instructions = info?.payment_instructions;
  const providerCheckoutMode = instructions?.qr_string ? 'qr' : instructions?.checkout_url ? 'gateway' : null;
  const applicationIconUrl = info?.application_icon_url ?? null;
  const showApplicationIcon = Boolean(applicationIconUrl && applicationIconUrl !== failedApplicationIconUrl);
  const amountDisplay = resolveCheckoutAmount(instructions, info?.amount ?? 0);
  const displayedAmount = amountDisplay.amount;

  function downloadQris() {
    const qrCanvas = qrCanvasRef.current;
    const logo = qrDownloadLogoRef.current;
    if (!qrCanvas || !qrCanvas.width || !qrCanvas.height) {
      setQrDownloadError('QRIS belum siap diunduh.');
      return;
    }
    if (!logo?.complete || !logo.naturalWidth || !logo.naturalHeight) {
      setQrDownloadError('Logo belum siap. Coba unduh QRIS lagi sebentar.');
      return;
    }

    try {
      const scale = 2;
      const padding = 40;
      const qrSize = Math.min(qrCanvas.width, qrCanvas.height) * scale;
      const logoMaxWidth = 220;
      const logoMaxHeight = 82;
      const qrisBadgeHeight = 28;
      const captionHeight = 38;
      const gapBeforeBadge = 12;
      const gapBeforeQr = 14;
      const gapAfterQr = 18;
      const width = qrSize + padding * 2;
      const height = padding * 2 + logoMaxHeight + gapBeforeBadge + qrisBadgeHeight + gapBeforeQr + qrSize + gapAfterQr + captionHeight;
      const brandedCanvas = document.createElement('canvas');
      brandedCanvas.width = width;
      brandedCanvas.height = height;
      const context = brandedCanvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');

      const background = context.createLinearGradient(0, 0, width, height);
      background.addColorStop(0, '#071725');
      background.addColorStop(1, '#0d2944');
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
      context.strokeStyle = '#1b5278';
      context.lineWidth = 2;
      context.strokeRect(1, 1, width - 2, height - 2);

      const logoScale = Math.min(logoMaxWidth / logo.naturalWidth, logoMaxHeight / logo.naturalHeight);
      const logoWidth = logo.naturalWidth * logoScale;
      const logoHeight = logo.naturalHeight * logoScale;
      let y = padding;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(logo, (width - logoWidth) / 2, y + (logoMaxHeight - logoHeight) / 2, logoWidth, logoHeight);
      y += logoMaxHeight + gapBeforeBadge;

      // Keep the QRIS mark separate from the provider-generated QR matrix.
      const badgeWidth = 112;
      const badgeX = (width - badgeWidth) / 2;
      context.fillStyle = '#0d2944';
      context.fillRect(badgeX, y, badgeWidth, qrisBadgeHeight);
      context.strokeStyle = '#258ba8';
      context.lineWidth = 1.5;
      context.strokeRect(badgeX + .75, y + .75, badgeWidth - 1.5, qrisBadgeHeight - 1.5);
      context.strokeStyle = '#49d8eb';
      context.fillStyle = '#49d8eb';
      context.lineWidth = 1.5;
      const markX = badgeX + 10;
      const markY = y + 6;
      for (const [dx, dy] of [[0, 0], [9, 0], [0, 9]] as const) {
        context.strokeRect(markX + dx, markY + dy, 7, 7);
        context.fillRect(markX + dx + 2, markY + dy + 2, 3, 3);
      }
      context.fillRect(markX + 10, markY + 10, 4, 4);
      context.font = '700 14px Arial, sans-serif';
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      context.fillStyle = '#c8fbff';
      context.fillText('QRIS', badgeX + 39, y + qrisBadgeHeight / 2);
      y += qrisBadgeHeight + gapBeforeQr;

      const qrX = (width - qrSize) / 2;
      context.fillStyle = '#ffffff';
      context.fillRect(qrX - 10, y - 10, qrSize + 20, qrSize + 20);
      // Copy the provider QR canvas unchanged; the selected logo stays outside its matrix.
      context.imageSmoothingEnabled = false;
      context.drawImage(qrCanvas, qrX, y, qrSize, qrSize);
      context.imageSmoothingEnabled = true;
      y += qrSize + gapAfterQr;

      context.font = '500 18px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#c0d4e3';
      context.fillText('Scan QRIS untuk membayar', width / 2, y + captionHeight / 2);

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
      const link = document.createElement('a');
      link.href = brandedCanvas.toDataURL('image/png');
      link.download = `bridge-cgspay-${safeReference}-qris.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setQrDownloadError('');
    } catch {
      setQrDownloadError('QRIS gagal diunduh. Coba lagi atau simpan gambar dari layar.');
    }
  }

  return <main className="checkout-page">
    <header className="checkout-header">
      <div className="checkout-header-brand">
        <a className="checkout-brand" href="/cgs_payment_hub.html" aria-label="Bridge CGS Pay Payment Hub">
          <img className="checkout-brand-logo" src="/bridge-cgspay-wordmark-glow.webp" alt="" />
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
        <span className="no-redirect"><ShieldCheck size={13} /> CGS CHECKOUT</span>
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
                ? `${instructions.payment_method_label} · ${instructions.qr_string ? 'nominal akhir terlihat setelah scan' : 'ikuti instruksi pembayaran'}`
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
                <strong>{providerCheckoutMode === 'qr' ? 'Instruksi pembayaran tersedia' : providerCheckoutMode === 'gateway' ? 'Checkout gateway tersedia' : 'Instruksi pembayaran belum tersedia'}</strong>
                <p>{providerCheckoutMode === 'qr'
                  ? 'Scan QR dari aplikasi pembayaran yang didukung. Anda tetap di halaman BRIDGE CGS PAY; status diperbarui otomatis setelah pembayaran terverifikasi.'
                  : providerCheckoutMode === 'gateway'
                    ? 'Lanjutkan melalui halaman gateway terverifikasi yang dibuka di tab baru. Checkout CGS tetap terbuka untuk memeriksa status; status PAID hanya berasal dari webhook terautentikasi.'
                    : 'Sesi pembayaran belum siap ditampilkan di checkout CGS. Segarkan halaman atau hubungi aplikasi penerima.'}</p>
              </div>
            </div>}
            {isPending && instructions && <div className="provider-instructions">
              <div className="checkout-methods">
                <div className="checkout-method-row">
                  <span className="checkout-method-icon"><CreditCard size={18} /></span>
                  <span className="checkout-method-copy"><small>METODE PEMBAYARAN</small><strong>{instructions.payment_method_label}</strong></span>
                </div>
                {gatewayLabel(instructions.gateway) && <div className="checkout-method-row">
                  <span className="checkout-method-icon checkout-method-icon--gateway"><ArrowUpRight size={18} /></span>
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
                    <img ref={qrDownloadLogoRef} src="/bridge-cgspay-wordmark-glow.webp" alt="BRIDGE CGS PAY" />
                  </div>
                  <div className="checkout-qris-logo" role="img" aria-label="QRIS">
                    <span><QrCode size={16} aria-hidden="true" /></span><strong>QRIS</strong>
                  </div>
                  <div className="checkout-qr-code">
                    {/* Keep the provider payload unmodified; branding stays outside the QR matrix. */}
                    <QRCodeCanvas ref={qrCanvasRef} value={instructions.qr_string} size={300} level="M" includeMargin title="Kode QRIS untuk pembayaran" />
                  </div>
                  <small className="checkout-qr-caption">Scan QR menggunakan aplikasi pembayaran yang didukung.</small>
                  <button className="button button--secondary checkout-qr-download" type="button" onClick={downloadQris}>
                    <Download size={15} /> Unduh QRIS
                  </button>
                  {qrDownloadError && <small className="checkout-qr-error" role="alert">{qrDownloadError}</small>}
                </div>
                : instructions.checkout_url
                  ? <a className="button button--primary provider-pay-link" href={instructions.checkout_url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                    <ArrowUpRight size={16} /> Lanjutkan via {gatewayLabel(instructions.gateway) || 'gateway pembayaran'}
                  </a>
                  : <p className="provider-total-note">Instruksi QR atau tautan gateway terverifikasi belum tersedia. Jangan membayar melalui tautan yang tidak tercantum di halaman ini.</p>}
              {instructions.qr_string && <div className="checkout-payment-tip">
                <CircleHelp size={19} />
                <span>{amountDisplay.source === 'qr'
                  ? 'Nominal pada QRIS menjadi acuan pembayaran. Periksa instruksi akhir di aplikasi sebelum konfirmasi.'
                  : 'Scan QR dan periksa jumlah yang ditampilkan di aplikasi pembayaran sebelum menyetujui.'}</span>
              </div>}
              {!instructions.qr_string && instructions.total_price !== null &&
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
