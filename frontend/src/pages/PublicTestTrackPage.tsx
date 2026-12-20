import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Search, Ticket } from 'lucide-react';
import PublicShell from '../components/PublicShell';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { publicApi } from '../lib/api';
import { useHospitalSlug, usePublicHospital, usePublicHref } from '../public/usePublicData';

interface GuestTrackResult {
  bookingReference: string | null;
  status: string;
  testName: string;
  department: string;
  bookingDate: string;
  tokenNumber: number | null;
  formattedToken: string | null;
  aheadCount: number | null;
  nowServingToken: number | null;
  nowServingFormatted: string | null;
  preparationInstructions: string | null;
  paymentNote: string;
}

export default function PublicTestTrackPage() {
  const { slug: paramSlug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const routeSlug = useHospitalSlug();
  const pubHref = usePublicHref();
  const { data: hospitalData, isError: hospitalError, error: hospitalErr } = usePublicHospital();

  const effectiveSlug = routeSlug || paramSlug || hospitalData?.hospital?.slug || '';
  const isHospitalNotFound =
    Boolean(routeSlug || paramSlug) &&
    hospitalError &&
    (hospitalErr as { response?: { status?: number } })?.response?.status === 404;

  const [refInput, setRefInput] = useState(searchParams.get('ref') ?? '');
  const [tokenInput, setTokenInput] = useState(searchParams.get('token') ?? '');
  const [phoneInput, setPhoneInput] = useState('');
  const [formErr, setFormErr] = useState('');
  const [activeQuery, setActiveQuery] = useState<{ ref?: string; token?: number; phone: string } | null>(null);

  const trackQ = useQuery<GuestTrackResult>({
    queryKey: ['public-guest-test-track', effectiveSlug, activeQuery?.ref, activeQuery?.token, activeQuery?.phone],
    queryFn: () =>
      publicApi.trackGuestTest(effectiveSlug, {
        ...(activeQuery?.ref ? { ref: activeQuery.ref } : {}),
        ...(activeQuery?.token != null ? { token: activeQuery.token } : {}),
        phone: activeQuery!.phone,
      }),
    enabled: Boolean(effectiveSlug && activeQuery),
    refetchInterval: 10_000,
    retry: false,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPhone = phoneInput.replace(/\D/g, '');
    const cleanedRef = refInput.trim().toUpperCase();
    const cleanedToken = tokenInput.trim();
    if (cleanedPhone.length < 10 || (!cleanedRef && !cleanedToken)) {
      setFormErr('Enter your 10-digit mobile number and either a Booking Reference or Token Number.');
      return;
    }
    const tokenNum = cleanedToken ? Number(cleanedToken) : undefined;
    if (cleanedToken && (!Number.isInteger(tokenNum) || (tokenNum ?? 0) <= 0)) {
      setFormErr('Token number must be a positive whole number.');
      return;
    }
    setFormErr('');
    setActiveQuery({
      ...(cleanedRef ? { ref: cleanedRef } : {}),
      ...(tokenNum != null ? { token: tokenNum } : {}),
      phone: cleanedPhone,
    });
  };

  const apiErrMsg = trackQ.error
    ? ((trackQ.error as { response?: { data?: { detail?: string; error?: string } } })?.response?.data?.detail ||
       (trackQ.error as { response?: { data?: { detail?: string; error?: string } } })?.response?.data?.error ||
       'Booking not found')
    : '';
  const shownError = formErr || apiErrMsg;

  return (
    <PublicShell>
      <div className="pub-container py-10 max-w-2xl space-y-6">
        <ServerWakeupBanner />

        {isHospitalNotFound ? (
          <div className="card text-center space-y-3">
            <span className="tag">404</span>
            <h1 className="text-xl font-semibold m-0">Hospital not found</h1>
            <Link to="/" className="btn inline-flex justify-center">
              Public Hospital Portal
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium mb-1" style={{ color: 'var(--pub-maroon)' }}>
                  <Link to={pubHref('/')} className="hover:underline">Home</Link> / Track Test Booking
                </div>
                <h1 className="text-2xl font-semibold m-0 flex items-center gap-2">
                  <Ticket size={22} style={{ color: 'var(--pub-maroon)' }} />
                  <span>Track Test &amp; Checkup Status</span>
                </h1>
              </div>
              <Link to={pubHref('/tests/book')} className="btn ghost text-xs">
                Book a Test
              </Link>
            </div>

            <form className="card space-y-4" onSubmit={handleSubmit}>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium block mb-1" htmlFor="track-ref">Booking Reference</label>
                  <input
                    id="track-ref"
                    className="input font-mono"
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value.toUpperCase())}
                    placeholder="e.g. TB-ABC123"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1" htmlFor="track-token">Or Token Number</label>
                  <input
                    id="track-token"
                    className="input font-mono"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 1"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium block mb-1" htmlFor="track-phone">Registered Phone Number *</label>
                <input
                  id="track-phone"
                  className="input"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="10-digit mobile number used during booking"
                  required
                />
              </div>
              <button type="submit" className="btn primary text-xs inline-flex items-center gap-1.5">
                <Search size={13} />
                <span>Track Status</span>
              </button>
            </form>

            {shownError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {shownError}
              </div>
            )}

            {trackQ.data && (
              <div className="card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs uppercase font-medium" style={{ color: 'var(--pub-muted)' }}>
                      {trackQ.data.department} · {trackQ.data.bookingDate}
                    </div>
                    <h2 className="text-lg font-semibold m-0 mt-0.5">{trackQ.data.testName}</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="chip info">{trackQ.data.status}</span>
                    <button
                      type="button"
                      className="btn ghost text-xs inline-flex items-center gap-1"
                      onClick={() => trackQ.refetch()}
                      disabled={trackQ.isFetching}
                    >
                      <RefreshCw size={12} className={trackQ.isFetching ? 'animate-spin' : ''} />
                      <span>Refresh</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--pub-line)', background: '#fdf9fa' }}>
                  <div>
                    <div style={{ color: 'var(--pub-muted)' }}>Token</div>
                    <div className="text-base font-bold font-mono">
                      {trackQ.data.formattedToken ? `#${trackQ.data.formattedToken}` : 'Pending'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--pub-muted)' }}>Reference</div>
                    <div className="font-semibold font-mono">{trackQ.data.bookingReference || '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--pub-muted)' }}>Now Serving</div>
                    <div className="font-semibold font-mono">
                      {trackQ.data.nowServingFormatted ? `#${trackQ.data.nowServingFormatted}` : '—'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--pub-muted)' }}>Ahead in Queue</div>
                    <div className="font-semibold font-mono">
                      {trackQ.data.aheadCount != null ? `${trackQ.data.aheadCount} ahead` : '—'}
                    </div>
                  </div>
                </div>

                {trackQ.data.preparationInstructions && (
                  <div className="text-xs rounded-lg border p-2.5" style={{ borderColor: 'var(--pub-line)' }}>
                    <strong>Preparation:</strong> {trackQ.data.preparationInstructions}
                  </div>
                )}

                <div className="text-xs" style={{ color: 'var(--pub-muted)' }}>
                  {trackQ.data.paymentNote}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
