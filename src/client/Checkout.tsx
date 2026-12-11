import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { AlertTriangle, ArrowUpRight, CalendarDays, CheckCircle2, CircleHelp, Clock3, CreditCard, Download, FileText, LockKeyhole, RefreshCw, ShieldCheck, ShoppingCart } from 'lucide-react';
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
  const qrBrandLogoRef = useRef<HTMLImageElement | null>(null);
  const qrSquareLogoRef = useRef<HTMLImageElement | null>(null);
  const qrHorizontalLogoRef = useRef<HTMLImageElement | null>(null);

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
    const squareLogo = qrSquareLogoRef.current;
    const horizontalLogo = qrHorizontalLogoRef.current;
    if (!qrCanvas || !qrCanvas.width || !qrCanvas.height) {
      setQrDownloadError('QRIS belum siap diunduh.');
      return;
    }
    if (!squareLogo?.complete || !squareLogo.naturalWidth || !squareLogo.naturalHeight ||
      !horizontalLogo?.complete || !horizontalLogo.naturalWidth || !horizontalLogo.naturalHeight) {
      setQrDownloadError('Logo belum siap. Coba unduh QRIS lagi sebentar.');
      return;
    }

    try {
      const scale = 2;
      const padding = 48;
      const qrSize = Math.min(qrCanvas.width, qrCanvas.height) * scale;
      const logoRowHeight = 300;
      const logoGap = 18;
      const titleHeight = 52;
      const subtitleHeight = 28;
      const captionHeight = 32;
      const gapAfterLogos = 22;
      const gapAfterTitle = 8;
      const gapBeforeQr = 26;
      const gapAfterQr = 22;
      const width = qrSize + padding * 2;
      const logoSlotWidth = (qrSize - logoGap) / 2;
      const height = padding * 2 + logoRowHeight + gapAfterLogos + titleHeight + gapAfterTitle + subtitleHeight + gapBeforeQr + qrSize + gapAfterQr + captionHeight;
      const brandedCanvas = document.createElement('canvas');
      brandedCanvas.width = width;
      brandedCanvas.height = height;
      const context = brandedCanvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');

      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.strokeStyle = '#d8e5f1';
      context.lineWidth = 2;
      context.strokeRect(1, 1, width - 2, height - 2);

      let y = padding;
      const drawLogoContain = (image: HTMLImageElement, x: number) => {
        const logoScale = Math.min(logoSlotWidth / image.naturalWidth, logoRowHeight / image.naturalHeight);
        const logoWidth = image.naturalWidth * logoScale;
        const logoHeight = image.naturalHeight * logoScale;
        context.drawImage(image, x + (logoSlotWidth - logoWidth) / 2, y + (logoRowHeight - logoHeight) / 2, logoWidth, logoHeight);
      };
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      drawLogoContain(squareLogo, padding);
      drawLogoContain(horizontalLogo, padding + logoSlotWidth + logoGap);
      y += logoRowHeight + gapAfterLogos;

      const titleBaseline = y + titleHeight / 2;
      context.font = '700 42px Arial, sans-serif';
      context.textBaseline = 'middle';
      const bridgeText = 'BRIDGE';
      const payText = 'CGSPAY';
      const titleGap = 13;
      const bridgeWidth = context.measureText(bridgeText).width;
      const payWidth = context.measureText(payText).width;
      const titleStart = (width - bridgeWidth - titleGap - payWidth) / 2;
      context.textAlign = 'left';
      context.fillStyle = '#102b4c';
      context.fillText(bridgeText, titleStart, titleBaseline);
      context.fillStyle = '#087fbe';
      context.fillText(payText, titleStart + bridgeWidth + titleGap, titleBaseline);
      y += titleHeight;

      context.font = '600 20px Arial, sans-serif';
      context.textAlign = 'center';
      context.fillStyle = '#526b80';
      context.fillText('PAYMENT HUB', width / 2, y + subtitleHeight / 2);
      y += subtitleHeight + gapBeforeQr;

      // Copy the provider QR canvas unchanged; the selected logo artwork stays outside its matrix.
      context.imageSmoothingEnabled = false;
      context.drawImage(qrCanvas, (width - qrSize) / 2, y, qrSize, qrSize);
      context.imageSmoothingEnabled = true;
      y += qrSize + gapAfterQr;

      context.font = '500 18px Arial, sans-serif';
      context.fillStyle = '#526b80';
      context.fillText('Scan QRIS untuk membayar', width / 2, y + captionHeight / 2);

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
          <img className="checkout-brand-logo" src="/bridge-cgspay-logo.png" alt="" />
          <span className="checkout-brand-copy"><strong>BRIDGE <span>CGS PAY</span></strong><small>PAYMENT HUB</small></span>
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
                  <div className="checkout-qr-brand">
                    <img ref={qrBrandLogoRef} src="/bridge-cgspay-logo.png" alt="" />
                    <span><strong>BRIDGE <em>CGSPAY</em></strong><small>PAYMENT HUB</small></span>
                  </div>
                  <img ref={qrSquareLogoRef} src="/bridge-cgspay-logo-square.webp" alt="" aria-hidden="true" hidden />
                  <img ref={qrHorizontalLogoRef} src="/bridge-cgspay-logo-horizontal.webp" alt="" aria-hidden="true" hidden />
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
