import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Calendar,
  FileText,
  FlaskConical,
  LogOut,
  Pill,
  Receipt,
  ShieldCheck,
  Stethoscope,
  TestTube2,
  UserCheck,
} from 'lucide-react';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { clearPatientToken, getPatientToken, patientPortalApi } from '../lib/api';

type SectionTab = 'queue' | 'tests' | 'insurance' | 'appointments' | 'reports' | 'prescriptions' | 'visits' | 'bills';

interface TestCatalogRow {
  id: number;
  name: string;
  category: string;
  department: string;
  price: number;
  preparationInstructions?: string;
}

interface PatientTestBookingRow {
  id: number;
  testName: string;
  department: string;
  bookingDate: string;
  source: 'DIRECT' | 'DOCTOR_REFERRAL';
  referralNote?: string;
  tokenNumber?: number | null;
  formattedToken?: string | null;
  status: 'BOOKED' | 'CHECKED_IN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  aheadCount?: number | null;
  nowServingFormatted?: string | null;
  paymentNote?: string;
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

interface LabReportDetail {
  id: number;
  testName: string;
  category?: string;
  specimen?: string;
  orderedAt?: string;
  results: Array<{
    parameterName: string;
    resultValue: string;
    unit?: string;
    normalRange?: string;
    abnormal?: boolean;
    releasedAt?: string;
  }>;
}

interface RadReportDetail {
  id: number;
  modality?: string;
  studyDescription?: string;
  accessionNumber?: string;
  findings?: string;
  impression?: string;
  recommendations?: string;
  signedAt?: string;
}

interface VisitDetail {
  id: string;
  date?: string;
  encounterType?: string;
  status?: string;
  doctorName?: string;
  departmentName?: string;
  diagnoses: Array<{ icd10Code?: string; description: string; diagnosisType?: string; primary?: boolean }>;
  advice: string[];
}

interface BillDetail {
  id: string;
  invoiceNumber: string;
  invoiceType?: string;
  status?: string;
  currency?: string;
  netAmount?: number;
  paidAmount?: number;
  balanceDue?: number;
  issuedAt?: string;
  payments?: Array<{
    id: string;
    amount: number;
    paymentMethod?: string;
    status?: string;
    refund?: boolean;
    referenceNumber?: string;
    createdAt?: string;
  }>;
}

function fmtDate(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function PatientPortalPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const token = slug ? getPatientToken(slug) : null;

  const initialTabParam = searchParams.get('tab');
  const initialTab: SectionTab =
    initialTabParam === 'book-test' || initialTabParam === 'tests'
      ? 'tests'
      : initialTabParam === 'appointments' ||
          initialTabParam === 'reports' ||
          initialTabParam === 'prescriptions' ||
          initialTabParam === 'visits' ||
          initialTabParam === 'bills'
        ? initialTabParam
        : 'queue';
  const initialCatalogParam = searchParams.get('catalogId') ?? '';

  const [tab, setTab] = useState<SectionTab>(initialTab);
  const [selectedLab, setSelectedLab] = useState<LabReportDetail | null>(null);
  const [selectedRad, setSelectedRad] = useState<RadReportDetail | null>(null);
  const [selectedVisit, setSelectedVisit] = useState<VisitDetail | null>(null);
  const [selectedBill, setSelectedBill] = useState<BillDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(initialCatalogParam);
  const [bookingDate, setBookingDate] = useState<string>(todayIstDate());
  const [bookingNotes, setBookingNotes] = useState('');
  const [bookingMsg, setBookingMsg] = useState('');

  useEffect(() => {
    if (!slug || !token) {
      navigate(slug ? `/h/${encodeURIComponent(slug)}/patient/login` : '/', { replace: true });
    }
  }, [slug, token, navigate]);

  const enabled = Boolean(slug && token);

  const profileQ = useQuery({
    queryKey: ['patient-portal', slug, 'profile'],
    queryFn: () => patientPortalApi.getProfile(slug),
    enabled,
  });

  const queueQ = useQuery({
    queryKey: ['patient-portal', slug, 'queue'],
    queryFn: () => patientPortalApi.getQueue(slug),
    enabled,
    refetchInterval: 10_000,
  });

  const apptQ = useQuery({
    queryKey: ['patient-portal', slug, 'appointments'],
    queryFn: () => patientPortalApi.getAppointments(slug),
    enabled,
  });

  const reportsQ = useQuery({
    queryKey: ['patient-portal', slug, 'reports'],
    queryFn: () => patientPortalApi.getReports(slug),
    enabled,
  });

  const rxQ = useQuery({
    queryKey: ['patient-portal', slug, 'prescriptions'],
    queryFn: () => patientPortalApi.getPrescriptions(slug),
    enabled,
  });

  const visitsQ = useQuery({
    queryKey: ['patient-portal', slug, 'visits'],
    queryFn: () => patientPortalApi.getVisits(slug),
    enabled,
  });

  const billsQ = useQuery({
    queryKey: ['patient-portal', slug, 'bills'],
    queryFn: () => patientPortalApi.getBills(slug),
    enabled,
  });

  const insuranceQ = useQuery<{
    disclaimer?: string;
    coverages?: Array<{
      id: number;
      coverageType: string;
      providerName: string;
      maskedNumber: string;
      policyHolderName: string;
      relationshipToPatient: string;
      validTo?: string | null;
      sumInsured?: number | null;
      verificationStatus: string;
      statusLabel?: string;
      submittedBy: string;
    }>;
    claims?: Array<{
      id: string;
      claimNumber: string;
      providerName?: string | null;
      maskedPolicyNumber?: string | null;
      admissionId?: string | null;
      invoiceNumber?: string | null;
      status: string;
      requestedAmount: number;
      approvedAmount?: number | null;
      settledAmount?: number | null;
      patientPayableAmount?: number | null;
    }>;
  }>({
    queryKey: ['patient-portal', slug, 'insurance'],
    queryFn: () => patientPortalApi.getInsurance(slug),
    enabled,
    retry: false,
  });

  const [insForm, setInsForm] = useState({
    coverageType: 'AYUSHMAN_BHARAT',
    providerName: 'Ayushman Bharat PM-JAY',
    cardOrPolicyNumber: '',
    policyHolderName: '',
    relationshipToPatient: 'SELF',
    validTo: '',
    sumInsured: '',
  });
  const [insMsg, setInsMsg] = useState('');
  const [insErr, setInsErr] = useState('');

  const submitInsMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      const rawNoSep = insForm.cardOrPolicyNumber.trim().replace(/[\s-]/g, '');
      if (/^\d{12}$/.test(rawNoSep)) {
        return Promise.reject(new Error('Aadhaar numbers (12 digits) must not be stored. Enter your PM-JAY ID or policy number.'));
      }
      return patientPortalApi.submitInsurance(slug, {
        coverageType: insForm.coverageType,
        providerName: insForm.providerName.trim(),
        cardOrPolicyNumber: insForm.cardOrPolicyNumber.trim(),
        policyHolderName: insForm.policyHolderName.trim() || profile?.fullName || 'Self',
        relationshipToPatient: insForm.relationshipToPatient,
        validTo: insForm.validTo || null,
        sumInsured: insForm.sumInsured ? Number(insForm.sumInsured) : null,
      });
    },
    onSuccess: () => {
      setInsErr('');
      setInsMsg('Coverage details submitted for hospital verification (status: Not verified).');
      setInsForm((f) => ({ ...f, cardOrPolicyNumber: '' }));
      qc.invalidateQueries({ queryKey: ['patient-portal', slug, 'insurance'] });
    },
    onError: (e: unknown) => {
      const detail = (e as { message?: string; response?: { data?: { detail?: string; error?: string } } });
      setInsErr(detail?.response?.data?.detail || detail?.response?.data?.error || detail?.message || 'Unable to submit coverage.');
      setInsMsg('');
    },
  });

  const testCatalogQ = useQuery<TestCatalogRow[]>({
    queryKey: ['patient-portal', slug, 'test-catalog'],
    queryFn: () => patientPortalApi.getTestCatalog(slug),
    enabled,
  });

  const testBookingsQ = useQuery<{ paymentNote?: string; bookings?: PatientTestBookingRow[] }>({
    queryKey: ['patient-portal', slug, 'test-bookings'],
    queryFn: () => patientPortalApi.getTestBookings(slug),
    enabled,
    refetchInterval: 10_000,
  });

  const bookTestMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedCatalogId) {
        return Promise.reject(new Error('Please choose a test or health checkup package.'));
      }
      return patientPortalApi.bookTest(slug, {
        catalogId: Number(selectedCatalogId),
        bookingDate,
        notes: bookingNotes.trim() || undefined,
      });
    },
    onSuccess: (created: PatientTestBookingRow) => {
      setDetailError('');
      setBookingMsg(
        `Booked ${created.testName} on ${created.bookingDate} — Token #${created.formattedToken || created.tokenNumber}. Pay at the counter.`,
      );
      setBookingNotes('');
      qc.invalidateQueries({ queryKey: ['patient-portal', slug, 'test-bookings'] });
    },
    onError: (e: unknown) => {
      const detail = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
      setDetailError(detail?.detail || detail?.error || (e instanceof Error ? e.message : 'Unable to book test.'));
      setBookingMsg('');
    },
  });

  const cancelBookingMut = useMutation({
    mutationFn: (id: number) => patientPortalApi.cancelTestBooking(slug, id),
    onSuccess: () => {
      setDetailError('');
      setBookingMsg('Test booking cancelled.');
      qc.invalidateQueries({ queryKey: ['patient-portal', slug, 'test-bookings'] });
    },
    onError: (e: unknown) => {
      const detail = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
      setDetailError(detail?.detail || detail?.error || 'Unable to cancel booking.');
      setBookingMsg('');
    },
  });

  const handleLogout = () => {
    clearPatientToken(slug);
    navigate(`/h/${encodeURIComponent(slug)}/patient/login`, { replace: true });
  };

  const openLabReport = async (id: number) => {
    setDetailError('');
    setSelectedRad(null);
    try {
      setSelectedLab(await patientPortalApi.getLabReport(slug, id));
    } catch {
      setDetailError('Unable to load lab report details.');
    }
  };

  const openRadReport = async (id: number) => {
    setDetailError('');
    setSelectedLab(null);
    try {
      setSelectedRad(await patientPortalApi.getRadiologyReport(slug, id));
    } catch {
      setDetailError('Unable to load radiology report details.');
    }
  };

  const openVisit = async (id: string) => {
    setDetailError('');
    try {
      setSelectedVisit(await patientPortalApi.getVisit(slug, id));
    } catch {
      setDetailError('Unable to load visit summary.');
    }
  };

  const openBill = async (id: string) => {
    setDetailError('');
    try {
      setSelectedBill(await patientPortalApi.getBill(slug, id));
    } catch {
      setDetailError('Unable to load invoice details.');
    }
  };

  const profile = profileQ.data;
  const tokens = queueQ.data?.tokens ?? [];
  const upcomingAppts = apptQ.data?.upcoming ?? [];
  const pastAppts = apptQ.data?.past ?? [];
  const labReports = reportsQ.data?.labReports ?? [];
  const radReports = reportsQ.data?.radiologyReports ?? [];
  const currentMeds = rxQ.data?.current ?? [];
  const pastMeds = rxQ.data?.past ?? [];
  const visits = Array.isArray(visitsQ.data) ? visitsQ.data : [];
  const bills = Array.isArray(billsQ.data) ? billsQ.data : [];
  const testCatalog = Array.isArray(testCatalogQ.data) ? testCatalogQ.data : [];
  const testBookings = Array.isArray(testBookingsQ.data?.bookings) ? testBookingsQ.data.bookings : [];
  const myCoverages = insuranceQ.data?.coverages ?? [];
  const myClaims = insuranceQ.data?.claims ?? [];
  const selectedCatalogItem = testCatalog.find((c) => String(c.id) === selectedCatalogId);

  const cards: Array<{ id: SectionTab; label: string; count: number; icon: React.ReactNode }> = [
    { id: 'queue', label: "Today's Queue", count: tokens.length, icon: <Activity size={16} /> },
    { id: 'tests', label: 'Book a Test', count: testBookings.length, icon: <TestTube2 size={16} /> },
    { id: 'insurance', label: 'My Insurance', count: myCoverages.length, icon: <ShieldCheck size={16} /> },
    { id: 'appointments', label: 'Appointments', count: upcomingAppts.length + pastAppts.length, icon: <Calendar size={16} /> },
    { id: 'reports', label: 'Reports', count: labReports.length + radReports.length, icon: <FlaskConical size={16} /> },
    { id: 'prescriptions', label: 'Prescriptions', count: currentMeds.length, icon: <Pill size={16} /> },
    { id: 'visits', label: 'Visit Summaries', count: visits.length, icon: <Stethoscope size={16} /> },
    { id: 'bills', label: 'Bills', count: bills.length, icon: <Receipt size={16} /> },
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      <div className="strip">
        <div className="strip-inner">
          <span className="truncate">
            {profile?.hospitalName || slug} · Patient Portal (Read-Only)
          </span>
          <div className="strip-links flex items-center gap-3">
            <Link to={`/h/${encodeURIComponent(slug)}`} className="strip-link">
              Hospital Home
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="strip-link inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <LogOut size={12} />
              Sign out
            </button>
          </div>
        </div>
      </div>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-6 space-y-5">
        <ServerWakeupBanner />

        {/* Patient Profile Card */}
        <section className="card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <UserCheck size={17} style={{ color: 'var(--accent)' }} />
              <h1 className="text-lg sm:text-xl font-semibold m-0">
                {profile?.fullName || (profileQ.isLoading ? 'Loading profile…' : 'Patient')}
              </h1>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: 'var(--muted)' }}>
              <span>UHID: <strong className="font-mono">{profile?.uhid || '—'}</strong></span>
              <span>Phone: <strong>{profile?.maskedPhone || '—'}</strong></span>
              {profile?.bloodGroup && <span>Blood Group: <strong>{profile.bloodGroup}</strong></span>}
              {profile?.gender && <span>Sex: <strong>{profile.gender}</strong></span>}
            </div>
          </div>

          <div className="text-xs" style={{ color: 'var(--muted)' }}>
            <div>Hospital: <strong>{profile?.hospitalName || slug}</strong></div>
            <div>Read-only session (1h expiry)</div>
          </div>
        </section>

        {/* Summary Navigation Cards */}
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {cards.map((c) => {
            const active = tab === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setTab(c.id);
                  setDetailError('');
                }}
                className="card text-left cursor-pointer transition-all"
                style={{
                  padding: '0.85rem',
                  borderColor: active ? 'var(--accent)' : undefined,
                  background: active ? 'var(--accent-soft, #fdeef2)' : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-1" style={{ color: active ? 'var(--accent)' : 'var(--muted)' }}>
                  {c.icon}
                  <span className="text-base font-semibold" style={{ color: 'var(--ink)' }}>{c.count}</span>
                </div>
                <div className="text-xs font-medium mt-2">{c.label}</div>
              </button>
            );
          })}
        </section>

        {detailError && (
          <div className="card text-sm" style={{ color: 'var(--alert)', borderColor: 'var(--alert)' }}>
            {detailError}
          </div>
        )}

        {/* Section Content */}
        {tab === 'queue' && (
          <section className="card space-y-3">
            <h2 className="text-base font-semibold m-0">Today&apos;s OPD Queue Position</h2>
            {queueQ.isLoading ? (
              <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>Loading today&apos;s queue…</p>
            ) : tokens.length === 0 ? (
              <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No OPD tokens issued for today.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {tokens.map((t: Record<string, unknown>) => (
                  <div key={String(t.tokenId)} className="border rounded-lg p-3.5 space-y-1.5" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-bold font-mono" style={{ color: 'var(--accent)' }}>
                        Token #{String(t.formattedToken || t.tokenNumber)}
                      </span>
                      <span className="tag">{String(t.status || '')}</span>
                    </div>
                    <div className="text-sm font-medium">{String(t.doctorName || 'Doctor')}</div>
                    <div className="text-xs" style={{ color: 'var(--muted)' }}>
                      {String(t.departmentName || '')} {t.branchName ? `· ${String(t.branchName)}` : ''}
                    </div>
                    <div className="text-xs pt-1 flex flex-wrap gap-3">
                      <span>Now serving: <strong>{String(t.nowInChamberToken || '—')}</strong></span>
                      <span>Ahead: <strong>{String(t.patientsAhead ?? 0)}</strong></span>
                      <span>Est. wait: <strong>{String(t.estimatedWaitMinutes ?? 0)} min</strong></span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'tests' && (
          <section className="space-y-4">
            <form onSubmit={(e) => bookTestMut.mutate(e)} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold m-0">Book a Test or Health Checkup</h2>
                <span className="tag">Pay at the counter</span>
              </div>

              {bookingMsg && (
                <div className="text-xs rounded-md p-2.5 border" style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                  {bookingMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium block mb-1" htmlFor="pt-test-catalog">Select Test / Package *</label>
                  <select
                    id="pt-test-catalog"
                    className="input w-full"
                    value={selectedCatalogId}
                    onChange={(e) => setSelectedCatalogId(e.target.value)}
                    required
                  >
                    <option value="">Choose diagnostic test or checkup…</option>
                    {testCatalog.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category}) — INR {t.price}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1" htmlFor="pt-test-date">Appointment Date *</label>
                  <input
                    id="pt-test-date"
                    type="date"
                    className="input w-full"
                    min={todayIstDate()}
                    max={maxIstDate(30)}
                    value={bookingDate}
                    onChange={(e) => setBookingDate(e.target.value)}
                    required
                  />
                </div>
              </div>

              {selectedCatalogItem && (
                <div className="rounded-lg p-3 text-xs space-y-1 border" style={{ borderColor: 'var(--border)', background: 'var(--bg)' }}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>{selectedCatalogItem.name}</strong>
                    <span className="font-semibold">INR {selectedCatalogItem.price} · Pay at the counter</span>
                  </div>
                  <div style={{ color: 'var(--muted)' }}>
                    Department: <strong>{selectedCatalogItem.department}</strong> · Category: <strong>{selectedCatalogItem.category}</strong>
                  </div>
                  {selectedCatalogItem.preparationInstructions && (
                    <div>
                      <strong>Preparation:</strong> {selectedCatalogItem.preparationInstructions}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <input
                  className="input flex-1 min-w-[200px]"
                  placeholder="Optional note (e.g. morning slot preferred)"
                  value={bookingNotes}
                  onChange={(e) => setBookingNotes(e.target.value)}
                />
                <button type="submit" className="btn primary text-xs" disabled={bookTestMut.isPending}>
                  {bookTestMut.isPending ? 'Booking…' : 'Book Test & Get Token'}
                </button>
              </div>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                Bookings can be scheduled from today up to 30 days ahead. Payment is collected at the hospital counter.
              </p>
            </form>

            <div className="card space-y-3">
              <h2 className="text-base font-semibold m-0">My Test Bookings</h2>
              {testBookingsQ.isLoading ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>Loading your test bookings…</p>
              ) : testBookings.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No test bookings yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {testBookings.map((b) => (
                    <div
                      key={b.id}
                      className="border rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{b.testName}</span>
                          {b.referralNote && <span className="tag">{b.referralNote}</span>}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {fmtDate(b.bookingDate)} · {b.department} · {b.paymentNote || 'Pay at the counter'}
                        </div>
                        <div className="text-xs font-mono">
                          {b.formattedToken ? (
                            <span>
                              Token <strong>#{b.formattedToken}</strong>
                              {b.aheadCount !== null && b.aheadCount !== undefined && ` · ${b.aheadCount} ahead`}
                              {b.nowServingFormatted && ` · Now serving #${b.nowServingFormatted}`}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--muted)' }}>Token issued at department check-in</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="tag">{b.status}</span>
                        {b.status === 'BOOKED' && (
                          <button
                            type="button"
                            className="btn ghost text-xs text-red-700"
                            disabled={cancelBookingMut.isPending}
                            onClick={() => cancelBookingMut.mutate(b.id)}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'appointments' && (
          <section className="card space-y-4">
            <h2 className="text-base font-semibold m-0">Appointments</h2>
            <div className="space-y-2">
              <h3 className="text-xs uppercase tracking-wide m-0" style={{ color: 'var(--muted)' }}>Upcoming ({upcomingAppts.length})</h3>
              {upcomingAppts.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No upcoming appointments.</p>
              ) : (
                <div className="space-y-2">
                  {upcomingAppts.map((a: Record<string, unknown>) => (
                    <div key={String(a.id)} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">{String(a.doctorName || 'Doctor')} · {String(a.departmentName || '')}</div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {fmtDate(String(a.appointmentDate || ''))}
                          {a.startTime ? ` · ${String(a.startTime).slice(0, 5)}` : ''}
                          {a.appointmentNumber ? ` · #${String(a.appointmentNumber)}` : ''}
                        </div>
                      </div>
                      <span className="tag">{String(a.status || '')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs uppercase tracking-wide m-0" style={{ color: 'var(--muted)' }}>Past ({pastAppts.length})</h3>
              {pastAppts.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No past appointments.</p>
              ) : (
                <div className="space-y-2">
                  {pastAppts.map((a: Record<string, unknown>) => (
                    <div key={String(a.id)} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">{String(a.doctorName || 'Doctor')} · {String(a.departmentName || '')}</div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {fmtDate(String(a.appointmentDate || ''))}
                          {a.appointmentNumber ? ` · #${String(a.appointmentNumber)}` : ''}
                        </div>
                      </div>
                      <span className="tag">{String(a.status || '')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'reports' && (
          <section className="space-y-4">
            <div className="card space-y-3">
              <h2 className="text-base font-semibold m-0">Verified &amp; Released Lab Reports</h2>
              {labReports.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No released lab reports yet.</p>
              ) : (
                <div className="space-y-2">
                  {labReports.map((r: Record<string, unknown>) => (
                    <div key={String(r.id)} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">{String(r.testName || 'Lab Report')}</div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          Released {fmtDate(String(r.releasedAt || r.orderedAt || ''))} · {String(r.parameterCount || 0)} parameter(s)
                        </div>
                      </div>
                      <button type="button" onClick={() => openLabReport(Number(r.id))} className="btn ghost text-xs">
                        View Results
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <h2 className="text-base font-semibold pt-2 m-0">Released Radiology Reports</h2>
              {radReports.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No released radiology reports yet.</p>
              ) : (
                <div className="space-y-2">
                  {radReports.map((r: Record<string, unknown>) => (
                    <div key={String(r.id)} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">
                          {String(r.modality || '')} — {String(r.studyDescription || 'Imaging Study')}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          Signed {fmtDate(String(r.signedAt || r.orderedAt || ''))}
                          {r.accessionNumber ? ` · ${String(r.accessionNumber)}` : ''}
                        </div>
                      </div>
                      <button type="button" onClick={() => openRadReport(Number(r.id))} className="btn ghost text-xs">
                        View Report
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedLab && (
              <div className="card space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold m-0">{selectedLab.testName} — Lab Results</h3>
                  <button type="button" className="btn ghost text-xs" onClick={() => setSelectedLab(null)}>Close</button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="text-left border-b" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                        <th className="py-2 pr-3">Parameter</th>
                        <th className="py-2 pr-3">Result</th>
                        <th className="py-2 pr-3">Normal Range</th>
                        <th className="py-2">Flag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedLab.results.map((item, idx) => (
                        <tr key={idx} className="border-b" style={{ borderColor: 'var(--border)' }}>
                          <td className="py-2 pr-3 font-medium">{item.parameterName}</td>
                          <td className="py-2 pr-3 font-mono">{item.resultValue} {item.unit || ''}</td>
                          <td className="py-2 pr-3">{item.normalRange || '—'}</td>
                          <td className="py-2">{item.abnormal ? <span className="tag">ABNORMAL</span> : 'Normal'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {selectedRad && (
              <div className="card space-y-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold m-0">
                    {selectedRad.modality} — {selectedRad.studyDescription}
                  </h3>
                  <button type="button" className="btn ghost text-xs" onClick={() => setSelectedRad(null)}>Close</button>
                </div>
                <div><strong>Findings:</strong> <p className="mt-0.5 mb-0 whitespace-pre-wrap">{selectedRad.findings || '—'}</p></div>
                <div><strong>Impression:</strong> <p className="mt-0.5 mb-0 whitespace-pre-wrap">{selectedRad.impression || '—'}</p></div>
                {selectedRad.recommendations && (
                  <div><strong>Recommendations:</strong> <p className="mt-0.5 mb-0 whitespace-pre-wrap">{selectedRad.recommendations}</p></div>
                )}
              </div>
            )}
          </section>
        )}

        {tab === 'prescriptions' && (
          <section className="card space-y-4">
            <h2 className="text-base font-semibold m-0">Current Prescriptions</h2>
            {currentMeds.length === 0 ? (
              <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No active prescriptions.</p>
            ) : (
              <div className="space-y-2">
                {currentMeds.map((m: Record<string, unknown>) => (
                  <div key={String(m.id)} className="border rounded-lg p-3 space-y-1" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        {String(m.drugName || '')} {m.dose ? `${String(m.dose)} ${String(m.doseUnit || '')}` : ''}
                      </span>
                      <span className="tag">{String(m.status || 'ACTIVE')}</span>
                    </div>
                    <div className="text-xs" style={{ color: 'var(--muted)' }}>
                      {String(m.route || '')} · {String(m.frequency || '')}
                      {m.durationDays ? ` · ${String(m.durationDays)} days` : ''}
                    </div>
                    {Boolean(m.instructions) && <div className="text-xs">{String(m.instructions)}</div>}
                  </div>
                ))}
              </div>
            )}

            {pastMeds.length > 0 && (
              <div className="space-y-2 pt-2">
                <h3 className="text-xs uppercase tracking-wide m-0" style={{ color: 'var(--muted)' }}>Past Medicines ({pastMeds.length})</h3>
                {pastMeds.map((m: Record<string, unknown>) => (
                  <div key={String(m.id)} className="border rounded-lg p-2.5 flex justify-between text-xs" style={{ borderColor: 'var(--border)' }}>
                    <span>{String(m.drugName || '')} · {String(m.frequency || '')}</span>
                    <span style={{ color: 'var(--muted)' }}>{String(m.status || '')}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'visits' && (
          <section className="space-y-4">
            <div className="card space-y-3">
              <h2 className="text-base font-semibold m-0">Visit Summaries</h2>
              {visits.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No visit summaries found.</p>
              ) : (
                <div className="space-y-2">
                  {visits.map((v: VisitDetail) => (
                    <div key={v.id} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">
                          {fmtDate(v.date)} · {v.doctorName || 'Attending Doctor'}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {v.departmentName || v.encounterType || 'Consultation'} · {v.diagnoses?.length || 0} diagnosis item(s)
                        </div>
                      </div>
                      <button type="button" onClick={() => openVisit(v.id)} className="btn ghost text-xs inline-flex items-center gap-1">
                        <FileText size={13} />
                        Open Summary
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedVisit && (
              <div className="card space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold m-0">
                    Visit Summary · {fmtDate(selectedVisit.date)}
                  </h3>
                  <button type="button" className="btn ghost text-xs" onClick={() => setSelectedVisit(null)}>Close</button>
                </div>
                <div className="text-xs" style={{ color: 'var(--muted)' }}>
                  Doctor: <strong>{selectedVisit.doctorName || '—'}</strong> · Department: <strong>{selectedVisit.departmentName || '—'}</strong>
                </div>
                <div>
                  <strong className="text-xs uppercase">Diagnoses</strong>
                  {selectedVisit.diagnoses.length === 0 ? (
                    <p className="text-xs m-0 mt-1" style={{ color: 'var(--muted)' }}>No recorded diagnoses.</p>
                  ) : (
                    <ul className="mt-1 mb-0 pl-5 text-xs space-y-1">
                      {selectedVisit.diagnoses.map((d, idx) => (
                        <li key={idx}>
                          {d.icd10Code ? <span className="font-mono">[{d.icd10Code}] </span> : ''}
                          {d.description}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <strong className="text-xs uppercase">Advice</strong>
                  {selectedVisit.advice.length === 0 ? (
                    <p className="text-xs m-0 mt-1" style={{ color: 'var(--muted)' }}>Follow prescribed medication schedule and hospital instructions.</p>
                  ) : (
                    <ul className="mt-1 mb-0 pl-5 text-xs space-y-1">
                      {selectedVisit.advice.map((a, idx) => (
                        <li key={idx}>{a}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {tab === 'bills' && (
          <section className="space-y-4">
            <div className="card space-y-3">
              <h2 className="text-base font-semibold m-0">Invoices &amp; Payment Status</h2>
              {bills.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No invoices found.</p>
              ) : (
                <div className="space-y-2">
                  {bills.map((b: BillDetail) => (
                    <div key={b.id} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium font-mono">{b.invoiceNumber}</div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {fmtDate(b.issuedAt)} · {b.invoiceType || ''} · Net {b.currency || 'INR'} {b.netAmount ?? 0} · Paid {b.paidAmount ?? 0} · Balance {b.balanceDue ?? 0}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="tag">{b.status || ''}</span>
                        <button type="button" onClick={() => openBill(b.id)} className="btn ghost text-xs">
                          Details
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedBill && (
              <div className="card space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold m-0 font-mono">{selectedBill.invoiceNumber}</h3>
                  <button type="button" className="btn ghost text-xs" onClick={() => setSelectedBill(null)}>Close</button>
                </div>
                <div className="text-xs" style={{ color: 'var(--muted)' }}>
                  Status: <strong>{selectedBill.status}</strong> · Net: <strong>{selectedBill.currency || 'INR'} {selectedBill.netAmount ?? 0}</strong> · Balance Due: <strong>{selectedBill.balanceDue ?? 0}</strong>
                </div>
                {(selectedBill.payments ?? []).length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-xs font-semibold">Payments</div>
                    {(selectedBill.payments ?? []).map((p) => (
                      <div key={p.id} className="text-xs flex justify-between border-t pt-1" style={{ borderColor: 'var(--border)' }}>
                        <span>{fmtDate(p.createdAt)} · {p.paymentMethod}</span>
                        <span>{p.refund ? '-' : ''}{selectedBill.currency || 'INR'} {p.amount} ({p.status})</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {tab === 'insurance' && (
          <section className="space-y-4">
            <div className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold m-0">My Insurance &amp; Ayushman Card</h2>
                <span className="tag">Manual Hospital Verification</span>
              </div>
              <p className="text-xs m-0" style={{ color: 'var(--warn-fg)' }}>
                {insuranceQ.data?.disclaimer || 'Not verified with NHA or the insurer system. Hospital staff verify coverage manually.'}
              </p>

              {myCoverages.length === 0 ? (
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No insurance or Ayushman Bharat card recorded yet. Submit your details below for hospital verification.
                </p>
              ) : (
                <div className="space-y-2">
                  {myCoverages.map((c) => (
                    <div key={c.id} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium">
                          {c.providerName} · <span className="font-mono">{c.maskedNumber}</span>
                        </div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {c.coverageType.replace(/_/g, ' ')} · Holder: {c.policyHolderName} ({c.relationshipToPatient})
                          {c.validTo ? ` · Valid to ${c.validTo}` : ''}
                        </div>
                      </div>
                      <span className="tag">{c.statusLabel || c.verificationStatus}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {myClaims.length > 0 && (
              <div className="card space-y-3">
                <h3 className="text-sm font-semibold m-0">Admission &amp; Claim Status ({myClaims.length})</h3>
                <div className="space-y-2">
                  {myClaims.map((cl) => (
                    <div key={cl.id} className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <div className="text-sm font-medium font-mono">{cl.claimNumber}</div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {cl.providerName || 'Insurer'} ({cl.maskedPolicyNumber || '****'}) · Requested INR {cl.requestedAmount}
                          {cl.approvedAmount != null ? ` · Approved INR ${cl.approvedAmount}` : ''}
                          {cl.settledAmount != null ? ` · Settled INR ${cl.settledAmount}` : ''}
                          {cl.patientPayableAmount != null ? ` · Patient Payable INR ${cl.patientPayableAmount}` : ''}
                        </div>
                      </div>
                      <span className="tag">{cl.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={(e) => submitInsMut.mutate(e)} className="card space-y-3">
              <h3 className="text-sm font-semibold m-0">Submit Coverage Details for Verification</h3>
              {insErr && <div className="text-xs text-red-600">{insErr}</div>}
              {insMsg && <div className="text-xs text-emerald-700">{insMsg}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Coverage Type</label>
                  <select className="input" value={insForm.coverageType} onChange={(e) => setInsForm({ ...insForm, coverageType: e.target.value })}>
                    <option value="AYUSHMAN_BHARAT">Ayushman Bharat (PM-JAY)</option>
                    <option value="PRIVATE_INSURANCE">Private Health Insurance</option>
                    <option value="OTHER_GOVT_SCHEME">Other Govt Scheme</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Insurer / TPA / Scheme *</label>
                  <input className="input" required value={insForm.providerName} onChange={(e) => setInsForm({ ...insForm, providerName: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Card / Policy Number * (do not enter Aadhaar)</label>
                  <input className="input" required placeholder="PMJAY-DEMO-1234" value={insForm.cardOrPolicyNumber} onChange={(e) => setInsForm({ ...insForm, cardOrPolicyNumber: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Policy Holder Name</label>
                  <input className="input" placeholder={profile?.fullName || 'Self'} value={insForm.policyHolderName} onChange={(e) => setInsForm({ ...insForm, policyHolderName: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Relationship</label>
                  <select className="input" value={insForm.relationshipToPatient} onChange={(e) => setInsForm({ ...insForm, relationshipToPatient: e.target.value })}>
                    <option value="SELF">Self</option>
                    <option value="SPOUSE">Spouse</option>
                    <option value="CHILD">Child</option>
                    <option value="PARENT">Parent</option>
                    <option value="DEPENDENT">Dependent</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Valid To (optional)</label>
                  <input className="input" type="date" value={insForm.validTo} onChange={(e) => setInsForm({ ...insForm, validTo: e.target.value })} />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" className="btn" disabled={submitInsMut.isPending}>
                  {submitInsMut.isPending ? 'Submitting…' : 'Submit for Hospital Verification'}
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
