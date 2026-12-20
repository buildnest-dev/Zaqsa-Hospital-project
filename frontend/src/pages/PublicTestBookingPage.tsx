import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, FlaskConical, KeyRound, ShieldCheck, Ticket, UserCheck } from 'lucide-react';
import PublicShell from '../components/PublicShell';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { publicApi } from '../lib/api';
import { getPatientLoginPath } from '../public/publicUrl';
import { useHospitalSlug, usePublicHospital, usePublicHref } from '../public/usePublicData';

interface PublicCatalogItem {
  id: number;
  name: string;
  category: string;
  department: string;
  price: number;
  preparationInstructions?: string | null;
}

interface GuestBookingConfirmation {
  id: number;
  bookingReference: string;
  tokenNumber: number;
  formattedToken: string;
  testName: string;
  department: string;
  price: number;
  preparationInstructions?: string | null;
  bookingDate: string;
  status: string;
  linkedToPatient?: boolean;
  paymentNote: string;
  hospitalSlug: string;
  hospitalName: string;
}

function todayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function maxIstDate(daysAhead = 30): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + daysAhead * 86_400_000));
}

export default function PublicTestBookingPage() {
  const { slug: paramSlug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const routeSlug = useHospitalSlug();
  const pubHref = usePublicHref();
  const { data: hospitalData, isLoading: loadingHospital, isError: hospitalError, error: hospitalErr } = usePublicHospital();

  const effectiveSlug = routeSlug || paramSlug || hospitalData?.hospital?.slug || '';
  const initialCatalogId = searchParams.get('catalogId') ?? '';

  const [step, setStep] = useState<'form' | 'otp' | 'confirmed'>('form');
  const [catalogId, setCatalogId] = useState(initialCatalogId);
  const [bookingDate, setBookingDate] = useState(todayIstDate());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [uhid, setUhid] = useState('');
  const [notes, setNotes] = useState('');
  const [websiteHp, setWebsiteHp] = useState('');
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [err, setErr] = useState('');
  const [receipt, setReceipt] = useState<GuestBookingConfirmation | null>(null);

  const isHospitalNotFound =
    Boolean(routeSlug || paramSlug) &&
    hospitalError &&
    (hospitalErr as { response?: { status?: number } })?.response?.status === 404;

  const catalogQ = useQuery<{ hospitalName: string; hospitalSlug: string; paymentNote: string; catalog: PublicCatalogItem[] }>({
    queryKey: ['public-test-catalog', effectiveSlug],
    queryFn: () => publicApi.getPublicTestCatalog(effectiveSlug),
    enabled: Boolean(effectiveSlug && !isHospitalNotFound),
  });

  const catalog = useMemo(() => catalogQ.data?.catalog ?? [], [catalogQ.data?.catalog]);
  const selectedItem = useMemo(
    () => catalog.find((c) => String(c.id) === catalogId) ?? catalog[0] ?? null,
    [catalog, catalogId],
  );

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => setCooldown((c) => (c <= 1 ? 0 : c - 1)), 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const hospitalName = catalogQ.data?.hospitalName || hospitalData?.hospital?.name || (loadingHospital ? 'Hospital Portal' : effectiveSlug);
  const registeredPatientLoginUrl = effectiveSlug
    ? `${getPatientLoginPath(effectiveSlug)}?next=${encodeURIComponent(`/h/${effectiveSlug}/patient?tab=book-test${selectedItem ? `&catalogId=${selectedItem.id}` : ''}`)}`
    : '/h/aarogya-demo/patient/login';

  const extractErr = (e: unknown, fallback: string) => {
    const ex = e as { response?: { status?: number; data?: { detail?: string; error?: string } } };
    if (!ex?.response || (ex.response.status && ex.response.status >= 502)) {
      return 'Server is waking up or unreachable. Please wait a moment and try again.';
    }
    return ex.response.data?.detail || ex.response.data?.error || fallback;
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setInfo('');
    if (!effectiveSlug) {
      setErr('Hospital portal not loaded yet.');
      return;
    }
    if (!name.trim() || phone.replace(/\D/g, '').length < 10) {
      setErr('Please enter your full name and a valid 10-digit phone number.');
      return;
    }
    if (!selectedItem) {
      setErr('Please choose a diagnostic test or health checkup.');
      return;
    }
    setBusy(true);
    try {
      const res = await publicApi.requestGuestTestOtp(effectiveSlug, {
        name: name.trim(),
        phone: phone.trim(),
        website: websiteHp,
      });
      setInfo(res?.message || 'If the details match, an OTP has been sent');
      setStep('otp');
      setCooldown(60);
    } catch (ex) {
      setErr(extractErr(ex, 'Unable to send OTP right now.'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!selectedItem) {
      setErr('Please select a test.');
      return;
    }
    setBusy(true);
    try {
      const created = await publicApi.bookGuestTest(effectiveSlug, {
        name: name.trim(),
        phone: phone.trim(),
        otp: otp.trim(),
        catalogId: selectedItem.id,
        bookingDate,
        uhid: uhid.trim() || undefined,
        notes: notes.trim() || undefined,
        website: websiteHp,
      });
      setReceipt(created);
      setStep('confirmed');
    } catch (ex) {
      setErr(extractErr(ex, 'Could not confirm your test booking.'));
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || busy || !effectiveSlug) return;
    setErr('');
    setInfo('');
    setBusy(true);
    try {
      const res = await publicApi.requestGuestTestOtp(effectiveSlug, {
        name: name.trim(),
        phone: phone.trim(),
        website: websiteHp,
      });
      setInfo(res?.message || 'If the details match, an OTP has been sent');
      setCooldown(60);
    } catch (ex) {
      setErr(extractErr(ex, 'Please wait before requesting another OTP.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <div className="pub-container py-10 max-w-3xl space-y-6">
        <ServerWakeupBanner />

        {isHospitalNotFound ? (
          <div className="card text-center space-y-3">
            <span className="tag">404</span>
            <h1 className="text-xl font-semibold m-0">Hospital not found</h1>
            <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
              No active hospital portal matches <span className="font-mono">{routeSlug || paramSlug}</span>.
            </p>
            <Link to="/" className="btn inline-flex justify-center">
              Public Hospital Portal
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium mb-1" style={{ color: 'var(--pub-maroon)' }}>
                  <Link to={pubHref('/')} className="hover:underline">Home</Link> / Diagnostic Test Booking
                </div>
                <h1 className="text-2xl font-semibold m-0 flex items-center gap-2">
                  <FlaskConical size={22} style={{ color: 'var(--pub-maroon)' }} />
                  <span>Book a Test or Health Checkup</span>
                </h1>
                <p className="text-sm m-0 mt-1" style={{ color: 'var(--pub-muted)' }}>
                  {hospitalName} · Pay at the counter when you arrive for sample collection or scanning.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to={registeredPatientLoginUrl} className="btn ghost text-xs inline-flex items-center gap-1.5">
                  <UserCheck size={14} />
                  <span>I am a registered patient</span>
                </Link>
                <Link to={pubHref('/tests/track')} className="btn ghost text-xs inline-flex items-center gap-1.5">
                  <Ticket size={14} />
                  <span>Track guest booking</span>
                </Link>
              </div>
            </div>

            {err && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {err}
              </div>
            )}
            {info && (
              <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                {info}
              </div>
            )}

            {step === 'confirmed' && receipt ? (
              <div className="card space-y-4">
                <div className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 size={22} />
                  <h2 className="text-lg font-semibold m-0">Test Booking Confirmed</h2>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 rounded-xl border p-4" style={{ borderColor: 'var(--pub-line)', background: '#fdf9fa' }}>
                  <div>
                    <div className="text-xs uppercase font-medium" style={{ color: 'var(--pub-muted)' }}>Token Number</div>
                    <div className="text-2xl font-bold font-mono mt-0.5" style={{ color: 'var(--pub-maroon)' }}>
                      #{receipt.formattedToken}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs uppercase font-medium" style={{ color: 'var(--pub-muted)' }}>Booking Reference</div>
                    <div className="text-xl font-bold font-mono mt-0.5">{receipt.bookingReference}</div>
                  </div>
                  <div>
                    <div className="text-xs" style={{ color: 'var(--pub-muted)' }}>Test / Package</div>
                    <div className="text-sm font-medium">{receipt.testName} ({receipt.department})</div>
                  </div>
                  <div>
                    <div className="text-xs" style={{ color: 'var(--pub-muted)' }}>Scheduled Date</div>
                    <div className="text-sm font-mono">{receipt.bookingDate} · INR {receipt.price}</div>
                  </div>
                </div>

                {receipt.preparationInstructions && (
                  <div className="rounded-lg border p-3 text-xs" style={{ borderColor: 'var(--pub-line)' }}>
                    <strong>Preparation Instructions:</strong> {receipt.preparationInstructions}
                  </div>
                )}

                <div className="text-xs rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                  <strong>{receipt.paymentNote}:</strong> Please bring your booking reference{' '}
                  <span className="font-mono font-semibold">{receipt.bookingReference}</span> to the reception / lab counter for check-in.
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link
                    to={pubHref(`/tests/track?ref=${encodeURIComponent(receipt.bookingReference)}`)}
                    className="btn primary text-xs inline-flex items-center gap-1.5"
                  >
                    <Ticket size={14} />
                    <span>Track My Test Booking</span>
                  </Link>
                  <button
                    type="button"
                    className="btn ghost text-xs"
                    onClick={() => {
                      setReceipt(null);
                      setOtp('');
                      setStep('form');
                      setInfo('');
                    }}
                  >
                    Book Another Test
                  </button>
                </div>
              </div>
            ) : step === 'otp' ? (
              <form className="card space-y-4" onSubmit={handleConfirmBooking}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <KeyRound size={16} style={{ color: 'var(--pub-maroon)' }} />
                    <span>Verify Phone OTP</span>
                  </div>
                  <button type="button" className="text-xs underline" onClick={() => setStep('form')}>
                    Change details
                  </button>
                </div>
                <p className="text-xs m-0" style={{ color: 'var(--pub-muted)' }}>
                  Enter the 6-digit OTP sent to complete booking <strong>{selectedItem?.name}</strong> on{' '}
                  <span className="font-mono">{bookingDate}</span>.
                </p>
                <div className="space-y-1">
                  <label className="text-xs font-medium block" htmlFor="guest-otp-input">6-Digit OTP *</label>
                  <input
                    id="guest-otp-input"
                    className="input font-mono tracking-widest"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code"
                    required
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    className="btn ghost text-xs"
                    disabled={cooldown > 0 || busy}
                    onClick={handleResend}
                  >
                    {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                  </button>
                  <button type="submit" className="btn primary text-xs" disabled={busy || otp.length !== 6}>
                    {busy ? 'Confirming…' : 'Verify & Confirm Booking'}
                  </button>
                </div>
              </form>
            ) : (
              <form className="card space-y-4" onSubmit={handleRequestOtp}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <ShieldCheck size={16} style={{ color: 'var(--pub-maroon)' }} />
                    <span>Book as Guest (Phone Verification)</span>
                  </div>
                  <span className="chip ok text-[11px]">PAY AT THE COUNTER</span>
                </div>

                {catalogQ.isLoading ? (
                  <p className="text-xs m-0" style={{ color: 'var(--pub-muted)' }}>Loading {hospitalName} test catalog…</p>
                ) : catalog.length === 0 ? (
                  <p className="text-xs m-0" style={{ color: 'var(--pub-muted)' }}>
                    No active diagnostic tests are published for this hospital yet.
                  </p>
                ) : (
                  <>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-test-select">Test or Package *</label>
                        <select
                          id="guest-test-select"
                          className="input"
                          value={selectedItem ? String(selectedItem.id) : ''}
                          onChange={(e) => setCatalogId(e.target.value)}
                          required
                        >
                          {catalog.map((c) => (
                            <option key={c.id} value={String(c.id)}>
                              {c.name} ({c.category}) — INR {c.price}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-test-date">Preferred Date *</label>
                        <input
                          id="guest-test-date"
                          type="date"
                          className="input"
                          min={todayIstDate()}
                          max={maxIstDate(30)}
                          value={bookingDate}
                          onChange={(e) => setBookingDate(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    {selectedItem && (
                      <div className="rounded-lg border p-3 text-xs space-y-1" style={{ borderColor: 'var(--pub-line)', background: '#fdf9fa' }}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span><strong>Department:</strong> {selectedItem.department}</span>
                          <span><strong>Fee:</strong> INR {selectedItem.price} (Pay at the counter)</span>
                        </div>
                        {selectedItem.preparationInstructions && (
                          <div style={{ color: 'var(--pub-muted)' }}>
                            <strong>Preparation:</strong> {selectedItem.preparationInstructions}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-name-input">Full Name *</label>
                        <input
                          id="guest-name-input"
                          className="input"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Priya Sharma"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-phone-input">Mobile Number *</label>
                        <input
                          id="guest-phone-input"
                          className="input"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="10-digit mobile number"
                          required
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-uhid-input">
                          Hospital UHID (optional, if registered)
                        </label>
                        <input
                          id="guest-uhid-input"
                          className="input font-mono"
                          value={uhid}
                          onChange={(e) => setUhid(e.target.value.toUpperCase())}
                          placeholder="Optional UHID"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1" htmlFor="guest-notes-input">Notes (optional)</label>
                        <input
                          id="guest-notes-input"
                          className="input"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="e.g. Morning preferred"
                        />
                      </div>
                    </div>

                    {/* Honeypot field */}
                    <input
                      type="text"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={websiteHp}
                      onChange={(e) => setWebsiteHp(e.target.value)}
                      className="hidden"
                      aria-hidden="true"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px]" style={{ color: 'var(--pub-muted)' }}>
                        Limit: 3 active future bookings per phone · Valid for {hospitalName} only
                      </span>
                      <button type="submit" className="btn primary text-xs" disabled={busy}>
                        {busy ? 'Sending OTP…' : 'Send OTP & Continue'}
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
