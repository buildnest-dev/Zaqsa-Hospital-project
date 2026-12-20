import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, KeyRound, Lock, Phone, RefreshCw, ShieldCheck } from 'lucide-react';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { ZaqsaLogo } from '../components/ZaqsaLogo';
import { getPatientToken, patientPortalApi, setPatientToken } from '../lib/api';
import { usePublicHospital } from '../public/usePublicData';

export default function PatientLoginPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawNext = searchParams.get('next') ?? '';
  const safePrefix = `/h/${encodeURIComponent(slug)}/patient`;
  const postLoginTarget =
    slug && rawNext.startsWith(safePrefix) ? rawNext : `/h/${encodeURIComponent(slug)}/patient`;
  const {
    data: hospitalData,
    isLoading: loadingHospital,
    isError: hospitalError,
    error: hospitalErrObj,
  } = usePublicHospital();

  const [step, setStep] = useState<'request' | 'verify'>('request');
  const [uhid, setUhid] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const isNotFound =
    !slug ||
    (hospitalError && (hospitalErrObj as { response?: { status?: number } })?.response?.status === 404);

  useEffect(() => {
    if (slug && getPatientToken(slug)) {
      navigate(postLoginTarget, { replace: true });
    }
  }, [slug, navigate, postLoginTarget]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const hospital = hospitalData?.hospital;
  const hospitalName = hospital?.name || (loadingHospital ? 'Loading hospital…' : slug);

  const extractErrMsg = (err: unknown, fallback: string) => {
    const ex = err as { response?: { status?: number; data?: { detail?: string; error?: string; message?: string } } };
    if (!ex?.response || (ex.response.status && ex.response.status >= 502)) {
      return 'Server is waking up or unreachable. Please wait a moment and try again.';
    }
    return ex.response.data?.detail || ex.response.data?.error || ex.response.data?.message || fallback;
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await patientPortalApi.requestOtp(slug, {
        uhid: uhid.trim().toUpperCase(),
        phone: phone.trim(),
      });
      setInfo(res?.message || 'If the details match, an OTP has been sent');
      setStep('verify');
      setCooldown(60);
    } catch (err) {
      setError(extractErrMsg(err, 'Unable to send OTP right now.'));
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || loading) return;
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await patientPortalApi.requestOtp(slug, {
        uhid: uhid.trim().toUpperCase(),
        phone: phone.trim(),
      });
      setInfo(res?.message || 'If the details match, an OTP has been sent');
      setCooldown(60);
    } catch (err) {
      setError(extractErrMsg(err, 'Please wait before requesting another OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await patientPortalApi.verifyOtp(slug, {
        uhid: uhid.trim().toUpperCase(),
        phone: phone.trim(),
        otp: otp.trim(),
      });
      if (!res?.accessToken) {
        setError('Login did not return an access token.');
        return;
      }
      setPatientToken(slug, res.accessToken);
      navigate(postLoginTarget, { replace: true });
    } catch (err) {
      setError(extractErrMsg(err, 'Invalid or expired OTP.'));
    } finally {
      setLoading(false);
    }
  };

  if (isNotFound) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
        <div className="card text-center max-w-md w-full space-y-3">
          <span className="tag">404</span>
          <h1 className="text-xl font-semibold m-0">Hospital not found</h1>
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            We could not find an active hospital portal for <span className="font-mono">{slug || '(empty)'}</span>.
          </p>
          <div className="pt-2">
            <Link to="/" className="btn">
              Public Hospital Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      <div className="strip">
        <div className="strip-inner">
          <span className="truncate">{hospitalName} · Patient Portal</span>
          <div className="strip-links">
            <Link to={`/h/${encodeURIComponent(slug)}`} className="strip-link inline-flex items-center gap-1">
              <ArrowLeft size={12} />
              Hospital Portal
            </Link>
          </div>
        </div>
      </div>

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md space-y-5">
          <div className="flex items-center justify-center">
            <ZaqsaLogo subtitle={`${hospitalName} · Read-Only Patient Access`} size="lg" />
          </div>

          <section className="card space-y-4">
            <div>
              <span className="tag inline-flex items-center gap-1.5">
                <ShieldCheck size={12} />
                Patient OTP Sign-In
              </span>
              <h1 className="text-[20px] font-medium mt-2 mb-1">
                {step === 'request' ? 'Access your health records' : 'Enter 6-digit OTP'}
              </h1>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                {step === 'request'
                  ? `Sign in strictly to ${hospitalName} using your UHID and registered phone number.`
                  : `Verify OTP for UHID ${uhid.trim().toUpperCase()} at ${hospitalName}.`}
              </p>
            </div>

            <ServerWakeupBanner />

            {info && (
              <div
                role="status"
                className="px-3.5 py-2.5 text-sm"
                style={{
                  borderRadius: 'var(--radius)',
                  background: 'var(--ok-bg, #edf7f1)',
                  border: '1px solid rgba(25, 118, 69, 0.25)',
                  color: 'var(--ok-fg, #14532d)',
                }}
              >
                {info}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-sm"
                style={{
                  borderRadius: 'var(--radius)',
                  border: '1px solid var(--alert)',
                  background: 'var(--alert-bg)',
                  color: 'var(--alert)',
                }}
              >
                {error}
              </div>
            )}

            {step === 'request' ? (
              <form onSubmit={handleRequestOtp} className="space-y-3.5">
                <div>
                  <label htmlFor="patient-uhid" className="block text-xs font-medium mb-1">
                    Hospital UHID
                  </label>
                  <input
                    id="patient-uhid"
                    type="text"
                    required
                    value={uhid}
                    onChange={(e) => setUhid(e.target.value)}
                    placeholder="e.g. SLK2026000003"
                    className="input w-full"
                    autoComplete="off"
                  />
                </div>

                <div>
                  <label htmlFor="patient-phone" className="block text-xs font-medium mb-1">
                    Registered Phone Number
                  </label>
                  <div className="relative">
                    <input
                      id="patient-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="input w-full pl-9"
                      autoComplete="tel"
                    />
                    <Phone
                      size={15}
                      className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--muted)' }}
                    />
                  </div>
                </div>

                <button type="submit" disabled={loading || loadingHospital} className="btn w-full justify-center">
                  <KeyRound size={15} />
                  {loading ? 'Sending OTP…' : 'Send OTP'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3.5">
                <div>
                  <label htmlFor="patient-otp" className="block text-xs font-medium mb-1">
                    6-Digit OTP
                  </label>
                  <div className="relative">
                    <input
                      id="patient-otp"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="input w-full pl-9 tracking-[0.25em] font-mono"
                      autoComplete="one-time-code"
                    />
                    <Lock
                      size={15}
                      className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--muted)' }}
                    />
                  </div>
                  <p className="text-[11px] mt-1 mb-0" style={{ color: 'var(--muted)' }}>
                    Expires in 5 minutes · Max 3 wrong attempts · Valid for 1 hour (read-only).
                  </p>
                </div>

                <button type="submit" disabled={loading || otp.length !== 6} className="btn w-full justify-center">
                  {loading ? 'Verifying…' : 'Verify & Open Portal'}
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('request');
                      setOtp('');
                      setError('');
                      setInfo('');
                    }}
                    className="btn ghost text-xs"
                  >
                    Change UHID / Phone
                  </button>

                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={cooldown > 0 || loading}
                    className="btn ghost text-xs inline-flex items-center gap-1"
                  >
                    <RefreshCw size={13} />
                    {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend OTP'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
