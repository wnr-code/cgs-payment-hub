import { useRef, useState, type FormEvent } from 'react';
import { useThemePreference } from './theme';
import ThemeToggle from './ThemeToggle';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bug,
  CheckCircle2,
  CircleHelp,
  LockKeyhole,
  MessageSquareWarning,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';

type ReportType = 'bug' | 'error' | 'crash' | 'feature_request' | 'security' | 'performance' | 'other';
type ReportPlatform = 'web' | 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'other';

interface SubmitReportResponse {
  submitted?: boolean;
  message?: string;
  error?: { message?: string };
}

const categories: Array<{ value: ReportType; label: string; description: string }> = [
  { value: 'bug', label: 'Bug', description: 'Fitur tidak berjalan seperti yang diharapkan.' },
  { value: 'error', label: 'Error', description: 'Pesan kesalahan atau proses gagal.' },
  { value: 'crash', label: 'Crash', description: 'Aplikasi berhenti atau halaman tertutup.' },
  { value: 'feature_request', label: 'Permintaan fitur', description: 'Usulan kemampuan atau penyempurnaan.' },
  { value: 'security', label: 'Keamanan', description: 'Temuan terkait keamanan aplikasi.' },
  { value: 'performance', label: 'Performa', description: 'Aplikasi terasa lambat atau tidak responsif.' },
  { value: 'other', label: 'Lainnya', description: 'Masukan yang belum masuk kategori lain.' },
];

const platforms: Array<{ value: ReportPlatform; label: string }> = [
  { value: 'web', label: 'Web' },
  { value: 'android', label: 'Android' },
  { value: 'ios', label: 'iOS' },
  { value: 'windows', label: 'Windows' },
  { value: 'macos', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
  { value: 'other', label: 'Lainnya' },
];

export default function BugReport() {
  const [theme, setTheme] = useThemePreference();
  const [type, setType] = useState<ReportType>('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [platform, setPlatform] = useState<ReportPlatform>('web');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const idempotencyKey = useRef('');

  function clearFeedbackForEdit() {
    idempotencyKey.current = '';
    setError('');
    setSuccess('');
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError('');
    setSuccess('');
    if (!idempotencyKey.current) idempotencyKey.current = `cgs-report-${crypto.randomUUID()}`;

    try {
      const response = await fetch('/api/v1/public/reports', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey.current,
        },
        body: JSON.stringify({
          type,
          title,
          description,
          app_version: appVersion,
          platform,
        }),
      });
      const payload = await response.json() as SubmitReportResponse;
      if (!response.ok) throw new Error(payload.error?.message || 'Laporan belum berhasil dikirim. Coba lagi nanti.');
      setSuccess(payload.message || 'Laporan berhasil dikirim. Terima kasih sudah membantu.');
      setTitle('');
      setDescription('');
      setAppVersion('');
      idempotencyKey.current = '';
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Laporan belum berhasil dikirim. Coba lagi nanti.');
    } finally {
      setSending(false);
    }
  }

  const selectedCategory = categories.find((category) => category.value === type);

  return (
    <main className="report-page" data-theme={theme}>
      <div className="report-glow report-glow--top" aria-hidden="true" />
      <div className="report-glow report-glow--bottom" aria-hidden="true" />
      <div className="report-shell">
        <header className="report-header">
          <a className="report-brand" href="/cgs_payment_hub.html" aria-label="Kembali ke Zevo Pay">
            <img className="report-brand-wordmark" src={theme === 'dark' ? '/zevo-wordmark-dark.png' : '/zevo-wordmark.png'} alt="Zevo Pay · Scan • Bayar • Selesai" />
          </a>
          <div className="report-header-actions">
            <ThemeToggle theme={theme} onToggle={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} />
            <a className="report-back-link" href="/cgs_payment_hub.html"><ArrowLeft size={15} /> Kembali ke Developer Hub</a>
          </div>
        </header>

        <section className="report-layout" aria-labelledby="report-title">
          <div className="report-intro">
            <div className="report-eyebrow"><span /> FEEDBACK / ISSUE REPORT</div>
            <h1 id="report-title">Ada yang<br /><em>tidak berjalan?</em></h1>
            <p className="report-lede">
              Ceritakan kendala atau ide yang kamu temukan. Detail yang jelas membantu kami memahami masalah dan menindaklanjutinya lebih cepat.
            </p>
            <div className="report-intro-card">
              <span className="report-intro-icon"><MessageSquareWarning size={18} /></span>
              <div><strong>Tujuan ditentukan dengan aman</strong><p>Relay memilih repository tujuan dari registry server. Form ini tidak dapat memilih repository.</p></div>
            </div>
            <div className="report-intro-card report-intro-card--security">
              <span className="report-intro-icon"><ShieldAlert size={18} /></span>
              <div><strong>Jaga informasi sensitif</strong><p>Jangan sertakan password, token, data pribadi, atau isi database pengguna.</p></div>
            </div>
            <div className="report-route-note"><LockKeyhole size={14} /><span>Kunci relay hanya digunakan di server Zevo Pay, tidak dikirim ke browser.</span></div>
          </div>

          <section className="report-card" aria-label="Formulir laporan">
            <div className="report-card-heading">
              <div className="report-card-icon"><Bug size={20} /></div>
              <div><span>FORMULIR LAPORAN</span><h2>Ceritakan masalahnya</h2></div>
            </div>

            <form className="report-form" onSubmit={(event) => void submitReport(event)}>
              <label className="report-field">
                <span>Kategori <b>*</b></span>
                <select value={type} onChange={(event) => { clearFeedbackForEdit(); setType(event.target.value as ReportType); }}>
                  {categories.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
                </select>
                <small>{selectedCategory?.description}</small>
              </label>

              <label className="report-field">
                <span>Judul singkat <b>*</b></span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => { clearFeedbackForEdit(); setTitle(event.target.value); }}
                  maxLength={180}
                  placeholder="Contoh: Checkout tidak memuat QRIS"
                  autoComplete="off"
                  required
                />
                <small>Ringkas masalahnya dalam satu kalimat.</small>
              </label>

              <label className="report-field">
                <span>Deskripsi <b>*</b></span>
                <textarea
                  value={description}
                  onChange={(event) => { clearFeedbackForEdit(); setDescription(event.target.value); }}
                  maxLength={6000}
                  rows={6}
                  placeholder="Apa yang kamu lakukan, apa yang terjadi, dan apa yang seharusnya terjadi?"
                  required
                />
                <small>{description.length.toLocaleString('id-ID')} / 6.000 karakter</small>
              </label>

              <div className="report-field-row">
                <label className="report-field">
                  <span>Platform</span>
                  <select value={platform} onChange={(event) => { clearFeedbackForEdit(); setPlatform(event.target.value as ReportPlatform); }}>
                    {platforms.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
                <label className="report-field">
                  <span>Versi aplikasi <i>Opsional</i></span>
                  <input
                    type="text"
                    value={appVersion}
                    onChange={(event) => { clearFeedbackForEdit(); setAppVersion(event.target.value); }}
                    maxLength={80}
                    placeholder="Contoh: 1.2.0"
                    autoComplete="off"
                  />
                </label>
              </div>

              <div className="report-disclosure">
                <CircleHelp size={16} />
                <p>Laporan diteruskan melalui WNR Central Report Relay ke tujuan yang telah didaftarkan. Laporan dapat menjadi GitHub Issue pada repository tujuan.</p>
              </div>

              {error && <div className="report-feedback report-feedback--error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
              {success && <div className="report-feedback report-feedback--success" role="status"><CheckCircle2 size={16} /><span>{success}</span></div>}

              <button className="report-submit" type="submit" disabled={sending}>
                {sending ? <RefreshCw className="report-spin" size={18} /> : <Send size={17} />}
                <span>{sending ? 'Mengirim laporan…' : 'Kirim laporan'}</span>
                {!sending && <ArrowRight size={17} />}
              </button>
              <div className="report-submit-note"><LockKeyhole size={13} /><span>Pengiriman aman melalui server · kunci API tidak berada di browser</span></div>
            </form>
          </section>
        </section>

        <footer className="report-footer">
          <span><strong>Zevo<span> Pay</span></strong><i>/</i> Bug &amp; Error Reports</span>
          <span><CheckCircle2 size={14} /> Diteruskan secara aman melalui relay</span>
        </footer>
      </div>
    </main>
  );
}
