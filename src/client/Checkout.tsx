import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, GitFork, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';

interface CheckoutInfo {
  payment_id: string;
  order_id: string;
  reference_code: string;
  amount: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED' | 'FAILED' | string;
  expires_at: string;
  paid_at: string | null;
  payment_instructions: unknown;
  provider_checkout_ready: boolean;
  description: string | null;
  application_name: string;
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

export default function Checkout() {
  const token = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) || '');
  const [info, setInfo] = useState<CheckoutInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState('');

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
  return <main className="checkout-page">
    <header className="checkout-header"><a className="checkout-brand" href="/cgs_payment_hub.html" aria-label="CGS Payment Hub"><span className="brand-mark"><GitFork size={20} /></span><span><strong>CGS<span>PAY</span></strong><small>PAYMENT HUB</small></span></a><span className="checkout-secure"><LockKeyhole size={14} /> SECURE CHECKOUT</span></header>
    <section className="checkout-card">
      <div className="checkout-topline"><span>PAY.CGS.MY.ID</span><span className="no-redirect"><ShieldCheck size={13} /> NO REDIRECT</span></div>
      {loading && !info ? <div className="checkout-loading"><RefreshCw size={19} className="spin" /><span>Memuat detail checkout…</span></div> : error && !info ? <div className="checkout-error"><AlertTriangle size={20} /><strong>Checkout tidak tersedia</strong><span>{error}</span></div> : info ? <>
        <div className="checkout-merchant"><div className="merchant-logo">CGS</div><div><span>PEMBAYARAN UNTUK</span><strong>{info.application_name}</strong></div></div>
        <div className="checkout-amount"><span>Total pembayaran</span><strong>{formatCurrency(info.amount, info.currency)}</strong><small>{info.description || 'Pembayaran melalui CGS Payment Hub'}</small></div>
        <div className={`checkout-status ${isPaid ? 'checkout-status--paid' : isPending ? 'checkout-status--pending' : 'checkout-status--closed'}`}>
          {isPaid ? <CheckCircle2 size={20} /> : isPending ? <Clock3 size={20} /> : <AlertTriangle size={20} />}
          <div><strong>{isPaid ? 'Pembayaran terverifikasi' : isPending ? 'Menunggu verifikasi provider' : `Checkout ${info.status.toLowerCase()}`}</strong><span>{isPaid ? `PAID diverifikasi ${formatDate(info.paid_at)}.` : isPending ? 'Status akan diperbarui otomatis setelah provider mengirim event bertanda tangan yang valid.' : 'Order ini tidak lagi menerima pembayaran.'}</span></div>
        </div>
        {isPending && <div className="provider-notice"><div className="notice-icon"><LockKeyhole size={17} /></div><div><strong>{info.provider_checkout_ready ? 'Instruksi provider tersedia' : 'Instruksi pembayaran belum tersedia'}</strong><p>{info.provider_checkout_ready ? 'Ikuti instruksi pembayaran yang disediakan connector resmi. Pastikan nominal dan kode referensi sesuai.' : 'Checkout ini belum menerima sesi pembayaran. Admin perlu menghubungkan adapter provider resmi terlebih dahulu. Tidak ada QR atau status lunas simulasi yang ditampilkan.'}</p></div></div>}
        {info.payment_instructions && <div className="provider-instructions"><span>Instruksi provider</span><pre>{JSON.stringify(info.payment_instructions, null, 2)}</pre></div>}
        <div className="checkout-details"><div><span>Kode referensi</span><code>{info.reference_code}</code></div><div><span>Order</span><code>{info.order_id}</code></div><div><span>Kedaluwarsa</span><span>{formatDate(info.expires_at)}</span></div></div>
        {error && <p className="checkout-inline-error"><AlertTriangle size={14} /> {error}</p>}
        <div className="checkout-footer"><span><ShieldCheck size={14} /> Status hanya berubah melalui verifikasi pembayaran yang sah.</span><button className="button button--secondary" onClick={() => { setLoading(true); void refresh(); }} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Perbarui status</button></div>
        {checkedAt && <div className="checkout-checked">Terakhir diperiksa {formatDate(checkedAt)}</div>}
      </> : null}
    </section>
    <footer className="checkout-legal"><span>CGS Payment Hub</span><span>Tidak ada pengalihan ke Trakteer</span><span>Order ID tidak membuktikan pembayaran</span></footer>
  </main>;
}
