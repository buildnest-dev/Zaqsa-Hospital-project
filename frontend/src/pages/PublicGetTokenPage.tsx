import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { publicApi } from '../lib/api';
import PublicShell from '../components/PublicShell';
import {
  type PublicIssuedTokenReceipt,
  usePublicDepartments,
  usePublicDoctorQueueStatus,
  usePublicDoctors,
  usePublicHospital,
  usePublicHref,
} from '../public/usePublicData';
import { formatTimeShort, publicSessionStatusMeta } from '../components/queue/publicQueueHelpers';
import TokenPrintSlip from '../components/queue/TokenPrintSlip';
import { extractApiError } from '../components/queue/types';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Clock, Ticket } from 'lucide-react';
import clsx from 'clsx';

export default function PublicGetTokenPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const pubHref = usePublicHref();
  const initialDeptParam = searchParams.get('departmentId') ?? '';
  const initialDocParam = searchParams.get('doctorId') ?? '';
  const initialSessionParam = searchParams.get('sessionId') ?? '';

  const { data: hospitalData, isLoading: loadingHospital } = usePublicHospital();
  const { data: departments = [] } = usePublicDepartments();
  const { data: doctors = [], isLoading: loadingDoctors } = usePublicDoctors();

  const queueMode = Boolean(hospitalData?.hospital?.queueMode);
  const branches = hospitalData?.branches ?? [];

  const [mode, setMode] = useState<'new' | 'returning'>('returning');
  const [departmentId, setDepartmentId] = useState<string>(initialDeptParam);
  const [doctorId, setDoctorId] = useState<string>(initialDocParam);
  const [sessionId, setSessionId] = useState<string>(initialSessionParam);
  const [receipt, setReceipt] = useState<PublicIssuedTokenReceipt | null>(null);
  const [registeredUhidHint, setRegisteredUhidHint] = useState<string>('');
  const [err, setErr] = useState<string>('');

  const [form, setForm] = useState({
    patientUhid: '',
    phoneLast4: '',
    firstName: '',
    lastName: '',
    phone: '',
    dateOfBirth: '',
    gender: 'MALE',
    email: '',
    city: '',
    chiefComplaint: '',
    website: '', // honeypot
  });

  // Derive doctor's department cleanly if doctorId came from URL without departmentId
  useEffect(() => {
    if (initialDocParam && doctors.length > 0 && !departmentId) {
      const doc = doctors.find((d) => String(d.id) === initialDocParam);
      if (doc?.departmentId) setDepartmentId(String(doc.departmentId));
    }
  }, [initialDocParam, doctors, departmentId]);

  const deptDoctors = useMemo(
    () => (departmentId ? doctors.filter((d) => String(d.departmentId) === departmentId) : doctors),
    [doctors, departmentId],
  );
  const visibleDoctors = deptDoctors.length > 0 ? deptDoctors : doctors;

  useEffect(() => {
    if (visibleDoctors.length > 0 && (!doctorId || !visibleDoctors.some((d) => String(d.id) === doctorId))) {
      setDoctorId(String(visibleDoctors[0].id));
      setSessionId('');
    }
  }, [visibleDoctors, doctorId]);

  const selectedDoctorNum = doctorId ? Number(doctorId) : 0;
  const { data: queueStatus, isLoading: loadingQueue } = usePublicDoctorQueueStatus(
    selectedDoctorNum,
    Boolean(queueMode && selectedDoctorNum > 0),
  );

  const sessions = useMemo(() => queueStatus?.sessions ?? [], [queueStatus?.sessions]);

  useEffect(() => {
    if (sessions.length === 0) {
      if (sessionId) setSessionId('');
      return;
    }
    const currentExists = sessionId && sessions.some((s) => String(s.id) === sessionId);
    if (!currentExists) {
      const openSession = sessions.find((s) => s.canIssueToken) ?? sessions[0];
      setSessionId(String(openSession.id));
    }
  }, [sessions, sessionId]);

  const selectedSession = sessions.find((s) => String(s.id) === sessionId) ?? null;
  const selectedDoctorObj = doctors.find((d) => String(d.id) === doctorId);

  const issueMut = useMutation({
    mutationFn: async () => {
      if (!doctorId) throw new Error('Please choose a doctor.');
      if (sessions.length === 0) throw new Error('This doctor has no OPD sessions scheduled today.');
      if (!selectedSession) throw new Error('Please select an OPD session.');
      if (!selectedSession.canIssueToken) {
        throw new Error(selectedSession.issueBlockedReason || 'This OPD session is not accepting tokens right now.');
      }

      if (mode === 'returning') {
        if (!form.patientUhid.trim()) throw new Error('Please enter your Patient UHID.');
        if (!/^\d{4}$/.test(form.phoneLast4.trim())) {
          throw new Error('Please enter the last 4 digits of your registered phone number.');
        }
      } else {
        if (!form.firstName.trim() || !form.lastName.trim() || !form.phone.trim() || !form.dateOfBirth) {
          throw new Error('Please fill in your name, phone number, and date of birth.');
        }
      }

      const branchId = String(selectedDoctorObj?.branchId || branches[0]?.id || '1');
      return publicApi.issueToken({
        branchId,
        doctorId: Number(doctorId),
        sessionId: Number(selectedSession.id),
        chiefComplaint: form.chiefComplaint.trim() || undefined,
        website: form.website,
        ...(mode === 'returning'
          ? {
              patientUhid: form.patientUhid.trim().toUpperCase(),
              phoneLast4: form.phoneLast4.trim(),
            }
          : {
              firstName: form.firstName.trim(),
              lastName: form.lastName.trim(),
              phone: form.phone.trim().replace(/[\s()-]/g, ''),
              dateOfBirth: form.dateOfBirth,
              gender: form.gender,
              email: form.email.trim() || undefined,
              city: form.city.trim() || undefined,
            }),
      });
    },
    onSuccess: (data: PublicIssuedTokenReceipt) => {
      setErr('');
      setRegisteredUhidHint('');
      setReceipt(data);
      qc.invalidateQueries({ queryKey: ['public-doctor-queue-status', Number(doctorId)] });
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { registeredUhid?: string } } };
      if (ex?.response?.data?.registeredUhid) {
        setRegisteredUhidHint(ex.response.data.registeredUhid);
      }
      setErr(extractApiError(e, 'Could not issue an OPD token. Please check your details and try again.'));
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    issueMut.mutate();
  };

  const resetAll = () => {
    setReceipt(null);
    setErr('');
    setRegisteredUhidHint('');
    setForm((prev) => ({
      ...prev,
      patientUhid: '',
      phoneLast4: '',
      firstName: '',
      lastName: '',
      phone: '',
      dateOfBirth: '',
      gender: 'MALE',
      email: '',
      city: '',
      chiefComplaint: '',
      website: '',
    }));
  };

  return (
    <PublicShell>
      <section className="hero">
        <div className="hero-inner">
          <div className="crumb">
            <Link to={pubHref('/')}>Home</Link> / Get OPD Token
          </div>
          <div className="eyebrow">Outpatient Queue</div>
          <h1>Get an OPD token</h1>
          <p>
            Join a doctor&apos;s queue for today using your UHID or quick patient registration, then track your turn live.
          </p>
        </div>
      </section>

      <div className="page">
        {!loadingHospital && !queueMode ? (
          <div className="card max-w-xl mx-auto space-y-4">
            <h2 className="text-[18px] font-medium m-0">Slot-based booking active</h2>
            <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
              This hospital is currently using time-slot bookings instead of live OPD tokens.
            </p>
            <Link to={pubHref('/book')} className="btn inline-flex items-center gap-2">
              <span>Continue to OPD booking</span>
              <ArrowRight size={15} />
            </Link>
          </div>
        ) : receipt ? (
          <div className="card max-w-2xl mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 no-print">
              <div className="flex items-center gap-3">
                <CheckCircle2 size={28} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
                <div>
                  <h2 className="text-[20px] font-semibold m-0">OPD Token Issued</h2>
                  <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
                    {receipt.isNewPatient
                      ? 'Your hospital UHID and today’s queue token are ready.'
                      : 'Keep your token number handy and track your turn live.'}
                  </p>
                </div>
              </div>
              <span className="chip ok">Confirmed</span>
            </div>

            <TokenPrintSlip
              hospitalName={hospitalData?.hospital?.name}
              branchName={receipt.token.branchName}
              doctorName={receipt.token.doctorName}
              departmentName={receipt.token.departmentName}
              sessionLabel={receipt.token.sessionLabel}
              sessionStartTime={receipt.token.sessionStartTime}
              sessionEndTime={receipt.token.sessionEndTime}
              queueDate={receipt.token.queueDate}
              formattedToken={receipt.token.formattedToken}
              patientName={receipt.patient.firstName}
              patientUhid={receipt.patient.uhid}
              isNewPatient={receipt.isNewPatient}
            />

            <div className="flex flex-wrap gap-3 pt-2 no-print">
              <Link
                to={pubHref(`/track?uhid=${encodeURIComponent(receipt.patient.uhid)}`)}
                className="btn inline-flex items-center gap-2"
              >
                <Ticket size={16} />
                <span>Track my token live</span>
                <ArrowRight size={15} />
              </Link>
              <Link
                to={pubHref(`/display/${receipt.token.doctorId}`)}
                target="_blank"
                className="btn ghost inline-flex items-center gap-2"
              >
                <span>Open waiting room display</span>
              </Link>
              <button type="button" className="btn ghost" onClick={resetAll}>
                Get another token
              </button>
            </div>
          </div>
        ) : (
          <div className="harbor-split items-start">
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Honeypot field hidden from human users */}
              <div
                aria-hidden="true"
                style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', overflow: 'hidden' }}
              >
                <label htmlFor="pub-token-website">Website</label>
                <input
                  id="pub-token-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={form.website}
                  onChange={(e) => setForm({ ...form, website: e.target.value })}
                />
              </div>

              {err && (
                <div className="alert err flex items-start gap-2" role="alert">
                  <AlertCircle size={18} className="shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div>{err}</div>
                    {registeredUhidHint && (
                      <div className="text-xs">
                        Your patient profile was created with UHID{' '}
                        <span className="font-mono font-semibold">{registeredUhidHint}</span>. You can switch to{' '}
                        <button
                          type="button"
                          className="underline font-semibold bg-transparent border-0 p-0 cursor-pointer"
                          style={{ color: 'inherit' }}
                          onClick={() => {
                            setMode('returning');
                            setForm((prev) => ({
                              ...prev,
                              patientUhid: registeredUhidHint,
                              phoneLast4: prev.phone.replace(/\D/g, '').slice(-4),
                            }));
                            setErr('');
                          }}
                        >
                          Returning patient (UHID)
                        </button>{' '}
                        to try another doctor or session.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Step 1: Doctor & Today's Session */}
              <div className="card space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[17px] font-medium m-0">1. Choose doctor &amp; today&apos;s OPD session</h2>
                  <Link to={pubHref('/track')} className="link text-xs">
                    Already have a token? Track live
                  </Link>
                </div>

                {loadingDoctors ? (
                  <div className="skeleton-mint h-[72px]" />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="field">
                      <label htmlFor="tok-dept">Department</label>
                      <select
                        id="tok-dept"
                        value={departmentId}
                        onChange={(e) => {
                          setDepartmentId(e.target.value);
                          setDoctorId('');
                          setSessionId('');
                        }}
                      >
                        <option value="">All departments</option>
                        {departments.map((d) => (
                          <option key={d.id} value={String(d.id)}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label htmlFor="tok-doc">Doctor *</label>
                      <select
                        id="tok-doc"
                        required
                        value={doctorId}
                        onChange={(e) => {
                          setDoctorId(e.target.value);
                          setSessionId('');
                        }}
                      >
                        {visibleDoctors.map((doc) => (
                          <option key={doc.id} value={String(doc.id)}>
                            {doc.fullName}
                            {doc.departmentName ? ` (${doc.departmentName})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                      Today&apos;s OPD sessions {queueStatus?.date ? `(${queueStatus.date})` : ''}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      Updates every 5s
                    </span>
                  </div>

                  {loadingQueue ? (
                    <div className="skeleton-mint h-[76px]" />
                  ) : sessions.length === 0 ? (
                    <div className="empty-mint text-sm" style={{ color: 'var(--muted)' }}>
                      No OPD sessions scheduled today for this doctor. Please select another doctor or check their weekly OPD timings.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {sessions.map((s) => {
                        const isSelected = String(s.id) === sessionId;
                        const stMeta = publicSessionStatusMeta(s.status);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSessionId(String(s.id))}
                            className={clsx(
                              'text-left rounded-xl p-3.5 transition-all cursor-pointer bg-white',
                            )}
                            style={{
                              border: isSelected ? '2px solid var(--green-700)' : '1px solid var(--line)',
                              background: isSelected ? 'var(--mint-50)' : '#ffffff',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-sm">{s.label || 'OPD Session'}</span>
                              <span className={`chip ${stMeta.chipClass}`}>{stMeta.label}</span>
                            </div>
                            <div className="text-xs mt-1 tabular-nums flex items-center gap-1.5" style={{ color: 'var(--muted)' }}>
                              <Clock size={12} />
                              <span>
                                {formatTimeShort(s.startTime)} – {formatTimeShort(s.endTime)}
                              </span>
                            </div>
                            <div className="text-xs mt-2 flex flex-wrap gap-3">
                              <span>
                                In chamber: <strong>{s.nowInChamberToken ? `#${s.nowInChamberToken}` : '—'}</strong>
                              </span>
                              <span>
                                Waiting: <strong>{s.waitingCount}</strong>
                              </span>
                            </div>
                            {!s.canIssueToken && s.issueBlockedReason && (
                              <div className="text-[11px] mt-1.5 font-medium" style={{ color: 'var(--warn-fg)' }}>
                                {s.issueBlockedReason}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Step 2: Patient Verification or Registration */}
              <div className="card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[17px] font-medium m-0">2. Patient details</h2>
                  <div className="seg" role="tablist" aria-label="Patient type">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'returning'}
                      className={clsx(mode === 'returning' && 'on')}
                      onClick={() => {
                        setMode('returning');
                        setErr('');
                      }}
                    >
                      Returning patient (UHID)
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'new'}
                      className={clsx(mode === 'new' && 'on')}
                      onClick={() => {
                        setMode('new');
                        setErr('');
                      }}
                    >
                      New patient
                    </button>
                  </div>
                </div>

                {mode === 'returning' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="field">
                      <label htmlFor="tok-uhid">Hospital UHID *</label>
                      <input
                        id="tok-uhid"
                        required
                        placeholder="e.g. MUM2026000001"
                        value={form.patientUhid}
                        onChange={(e) => setForm({ ...form, patientUhid: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tok-last4">Last 4 digits of registered phone *</label>
                      <input
                        id="tok-last4"
                        required
                        inputMode="numeric"
                        maxLength={4}
                        pattern="[0-9]{4}"
                        placeholder="e.g. 4321"
                        value={form.phoneLast4}
                        onChange={(e) =>
                          setForm({ ...form, phoneLast4: e.target.value.replace(/\D/g, '').slice(0, 4) })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="field">
                      <label htmlFor="tok-fn">First name *</label>
                      <input
                        id="tok-fn"
                        required
                        value={form.firstName}
                        onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tok-ln">Last name *</label>
                      <input
                        id="tok-ln"
                        required
                        value={form.lastName}
                        onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tok-phone">Mobile number *</label>
                      <input
                        id="tok-phone"
                        required
                        type="tel"
                        placeholder="+919876543210 or 10 digits"
                        value={form.phone}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tok-dob">Date of birth *</label>
                      <input
                        id="tok-dob"
                        required
                        type="date"
                        max={new Date().toISOString().slice(0, 10)}
                        value={form.dateOfBirth}
                        onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tok-gender">Gender *</label>
                      <select
                        id="tok-gender"
                        value={form.gender}
                        onChange={(e) => setForm({ ...form, gender: e.target.value })}
                      >
                        <option value="MALE">Male</option>
                        <option value="FEMALE">Female</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="tok-city">City (optional)</label>
                      <input
                        id="tok-city"
                        value={form.city}
                        onChange={(e) => setForm({ ...form, city: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="tok-cc">Reason for visit (optional)</label>
                  <input
                    id="tok-cc"
                    maxLength={250}
                    placeholder="e.g. Fever for 2 days, follow-up visit"
                    value={form.chiefComplaint}
                    onChange={(e) => setForm({ ...form, chiefComplaint: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link to={pubHref('/doctors')} className="btn ghost inline-flex items-center gap-1.5">
                  <ArrowLeft size={15} />
                  <span>Browse all doctors</span>
                </Link>
                <button
                  type="submit"
                  className="btn"
                  disabled={issueMut.isPending || !selectedSession || !selectedSession.canIssueToken}
                >
                  <Ticket size={16} />
                  <span>{issueMut.isPending ? 'Issuing token…' : 'Get OPD token'}</span>
                </button>
              </div>
            </form>

            <aside className="panel-mint space-y-4">
              <span className="tag">Live OPD Token Queue</span>
              <h3 className="text-[18px] font-medium m-0">
                {selectedDoctorObj ? selectedDoctorObj.fullName : 'Select a doctor'}
              </h3>
              {selectedSession ? (
                <div className="space-y-2 text-sm">
                  <div>
                    <strong>Session:</strong> {selectedSession.label || 'OPD'} (
                    {formatTimeShort(selectedSession.startTime)} – {formatTimeShort(selectedSession.endTime)})
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="p-2.5 rounded-xl bg-white text-center" style={{ border: '1px solid var(--line)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>In Chamber</div>
                      <div className="text-lg font-bold tabular-nums" style={{ color: 'var(--green-700)' }}>
                        {selectedSession.nowInChamberToken || '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white text-center" style={{ border: '1px solid var(--line)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>Next</div>
                      <div className="text-lg font-bold tabular-nums">
                        {selectedSession.nextToken || '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white text-center" style={{ border: '1px solid var(--line)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>Waiting</div>
                      <div className="text-lg font-bold tabular-nums">{selectedSession.waitingCount}</div>
                    </div>
                  </div>
                  <p className="text-xs m-0 pt-2" style={{ color: 'var(--muted)' }}>
                    Already issued a token today?{' '}
                    <Link to={pubHref('/track')} className="underline font-medium" style={{ color: 'var(--green-700)' }}>
                      Track your live queue position
                    </Link>
                    .
                  </p>
                </div>
              ) : (
                <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                  Choose a doctor to inspect today&apos;s live session numbers and get your token.
                </p>
              )}
            </aside>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
