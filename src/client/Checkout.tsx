import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { AlertTriangle, ArrowUpRight, CheckCircle2, Clock3, Download, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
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
  const qrAmountDifference = amountDisplay.qrDifference ?? 0;
  const qrAmountDiffers = amountDisplay.qrDifference !== null && amountDisplay.qrDifference !== 0;

  function downloadQris() {
    const canvas = qrCanvasRef.current;
    if (!canvas) {
      setQrDownloadError('QRIS belum siap diunduh.');
      return;
    }
    try {
      const link = document.createElement('a');
      link.href = canvas.toDataURL('image/png');
      link.download = `bridge-cgs-pay-${info?.reference_code.replace(/[^a-zA-Z0-9_-]/g, '-') || 'payment'}-qris.png`;
      link.click();
      setQrDownloadError('');
    } catch {
      setQrDownloadError('QRIS gagal diunduh. Coba lagi atau simpan gambar dari layar.');
    }
  }

  return <main className="checkout-page">
    <header className="checkout-header">
      <a className="checkout-brand" href="/cgs_payment_hub.html" aria-label="Bridge CGS Pay Payment Hub">
        <img className="checkout-brand-logo" src="/bridge-cgspay-logo.png" alt="" />
        <span className="checkout-brand-copy"><strong>BRIDGE <span>CGS PAY</span></strong><small>PAYMENT HUB</small></span>
      </a>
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
                ? `${instructions.payment_method_label} · nominal transaksi ${formatCurrency(instructions.amount, info.currency)}${info.requested_amount !== info.amount ? ` · nominal diminta ${formatCurrency(info.requested_amount, info.currency)}` : ''}`
                : info.description || 'Pembayaran melalui CGS Payment Hub'}</small>
              {qrAmountDiffers && <div className="checkout-amount-warning" role="status">
                <AlertTriangle size={15} />
                <span>Nominal QR {qrAmountDifference > 0 ? 'lebih tinggi' : 'lebih rendah'} {formatCurrency(Math.abs(qrAmountDifference), info.currency)} daripada nominal transaksi {formatCurrency(instructions?.amount ?? info.amount, info.currency)}. Gunakan nominal QR di atas sebagai acuan dan cocokkan biaya akhir sebelum konfirmasi.</span>
              </div>}
            </div>
            <div className={`checkout-status ${isPaid ? 'checkout-status--paid' : isPending ? 'checkout-status--pending' : 'checkout-status--closed'}`}>
              {isPaid ? <CheckCircle2 size={20} /> : isPending ? <Clock3 size={20} /> : <AlertTriangle size={20} />}
              <div>
                <strong>{isPaid ? 'Pembayaran terverifikasi' : isPending ? 'Menunggu konfirmasi pembayaran' : `Checkout ${info.status.toLowerCase()}`}</strong>
                <span>{isPaid
                  ? `PAID diverifikasi ${formatDate(info.paid_at)}.`
                  : isPending
                    ? 'Status diperbarui otomatis setelah pembayaran terkonfirmasi dan detail transaksi cocok.'
                    : 'Order ini tidak lagi menerima pembayaran.'}</span>
              </div>
            </div>
            {isPending && <div className="provider-notice">
              <div className="notice-icon"><LockKeyhole size={17} /></div>
              <div>
                <strong>{providerCheckoutMode === 'qr' ? 'Instruksi QR tersedia' : providerCheckoutMode === 'gateway' ? 'Checkout gateway tersedia' : 'Instruksi pembayaran belum tersedia'}</strong>
                <p>{providerCheckoutMode === 'qr'
                  ? 'Scan QR dari aplikasi pembayaran yang didukung. Cocokkan nominal sebelum konfirmasi; status diperbarui setelah pembayaran terverifikasi.'
                  : providerCheckoutMode === 'gateway'
                    ? 'Lanjutkan melalui halaman gateway terverifikasi yang dibuka di tab baru. Checkout CGS tetap terbuka untuk memeriksa status; status PAID hanya berasal dari webhook terautentikasi.'
                    : 'Sesi pembayaran belum siap ditampilkan di checkout CGS. Segarkan halaman atau hubungi aplikasi penerima.'}</p>
              </div>
            </div>}
            {isPending && instructions && <div className="provider-instructions">
              <span>Metode pembayaran · {instructions.payment_method_label}</span>
              {gatewayLabel(instructions.gateway) && <span>Gateway pembayaran · {gatewayLabel(instructions.gateway)}</span>}
              {amountDisplay.showTrakteerPreview && instructions.estimated_fee !== null && instructions.estimated_fee > 0 &&
                <span>Perkiraan biaya pembayaran · {formatCurrency(instructions.estimated_fee, info.currency)}</span>}
              {instructions.qr_string
                ? <div className="checkout-qr">
                  <QRCodeCanvas ref={qrCanvasRef} value={instructions.qr_string} size={240} level="M" includeMargin />
                  <small>Scan QR menggunakan aplikasi pembayaran. Cocokkan nominal sebelum menyetujui.</small>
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
              {instructions.qr_string && (amountDisplay.source === 'qr'
                ? <small className="provider-total-note">Nominal utama di atas dibaca langsung dari QRIS. Perkiraan biaya tidak dipakai sebagai nominal QR; aplikasi pembayaran mungkin menambahkan biaya terpisah.</small>
                : <small className="provider-total-note">CGS tidak dapat memverifikasi nominal yang tertanam di QR ini. Periksa jumlah di aplikasi setelah scan; jangan bayar jika berbeda dari nominal yang disepakati.</small>)}
              {!instructions.qr_string && instructions.total_price !== null &&
                <small className="provider-total-note">Total ini merupakan perkiraan; ikuti jumlah akhir yang ditampilkan halaman pembayaran sebelum membayar.</small>}
            </div>}
            {isPaid && info.return_url && <div className="checkout-return">
              <a className="button button--primary" href={info.return_url} rel="noreferrer"><ArrowUpRight size={15} /> Kembali ke aplikasi</a>
            </div>}
            <div className="checkout-details">
              <div><span>Kode referensi</span><code>{info.reference_code}</code></div>
              <div><span>Order</span><code>{info.order_id}</code></div>
              <div><span>Kedaluwarsa</span><span>{formatDate(info.expires_at)}</span></div>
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
    <footer className="checkout-legal"><span>BRIDGE CGS PAY</span><span>Checkout aman di CGS Payment Hub</span><span>Order ID tidak membuktikan pembayaran</span></footer>
  </main>;
}
