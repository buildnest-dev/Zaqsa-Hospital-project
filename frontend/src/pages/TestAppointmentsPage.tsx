import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Link2, Plus, RefreshCw, Search, UserPlus } from 'lucide-react';
import { patientApi, testBookingsApi } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';

type BookingSource = 'DIRECT' | 'DOCTOR_REFERRAL';

interface TestCatalogItem {
  id: number;
  name: string;
  category: string;
  department: string;
  price: number;
  preparationInstructions?: string;
}

interface TestBookingItem {
  id: number;
  bookingReference?: string | null;
  isGuest?: boolean;
  guestName?: string | null;
  guestPhone?: string | null;
  patientId?: string | null;
  patientName?: string;
  patientUhid?: string;
  testName: string;
  department: string;
  bookingDate: string;
  source: BookingSource;
  referredByDoctorName?: string;
  referralNote?: string;
  tokenNumber?: number | null;
  formattedToken?: string | null;
  status: 'BOOKED' | 'CHECKED_IN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  notes?: string;
}

interface PatientSearchHit {
  id: string;
  uhid: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

function todayIstIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function maxIstIso(daysAhead = 30): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function statusChip(status: TestBookingItem['status']): string {
  if (status === 'COMPLETED') return 'chip ok';
  if (status === 'CANCELLED') return 'chip bad';
  if (status === 'IN_PROGRESS') return 'chip warn';
  if (status === 'CHECKED_IN') return 'chip info';
  return 'chip duty';
}

export default function TestAppointmentsPage() {
  const { user, hasRole } = useAuth();
  const qc = useQueryClient();

  const rolesUpper = useMemo(() => new Set((user?.roles ?? []).map((r) => r.toUpperCase())), [user?.roles]);
  const isAdminOrRec = hasRole('HOSPITAL_ADMIN', 'RECEPTIONIST');
  const isLab = isAdminOrRec || hasRole('LAB_TECH', 'PATHOLOGIST');
  const isRad = isAdminOrRec || hasRole('RADIOLOGIST', 'RADIOLOGY_TECH');
  const isDoctorOnly = !isLab && !isRad && rolesUpper.size > 0;

  const [tab, setTab] = useState<BookingSource>(isDoctorOnly ? 'DOCTOR_REFERRAL' : 'DIRECT');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [walkInOpen, setWalkInOpen] = useState(false);
  const [walkInUhid, setWalkInUhid] = useState('');
  const [walkInCatalogId, setWalkInCatalogId] = useState<string>('');
  const [walkInDate, setWalkInDate] = useState<string>(todayIstIso());
  const [walkInNotes, setWalkInNotes] = useState('');

  const [linkingBooking, setLinkingBooking] = useState<TestBookingItem | null>(null);
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');

  const patientSearchQ = useQuery<PatientSearchHit[]>({
    queryKey: ['test-booking-link-search', submittedSearch],
    queryFn: async () => {
      const res = await patientApi.search(submittedSearch, 0, 15);
      return Array.isArray(res?.content) ? res.content : Array.isArray(res) ? res : [];
    },
    enabled: Boolean(linkingBooking && isAdminOrRec && submittedSearch.trim().length > 0),
  });

  const linkPatientMut = useMutation({
    mutationFn: async (vars: { bookingId: number; patientId: string; alsoCheckIn: boolean }) => {
      const linked = await testBookingsApi.linkPatient(vars.bookingId, { patientId: vars.patientId });
      if (vars.alsoCheckIn) {
        return testBookingsApi.checkIn(vars.bookingId);
      }
      return linked;
    },
    onSuccess: (updated, vars) => {
      setErr('');
      setMsg(
        vars.alsoCheckIn
          ? `Patient linked and checked in (#${updated?.formattedToken ?? updated?.tokenNumber ?? ''}).`
          : 'Guest booking linked to registered patient. Ready for check-in.',
      );
      setLinkingBooking(null);
      setPatientSearchQuery('');
      setSubmittedSearch('');
      qc.invalidateQueries({ queryKey: ['staff-test-bookings'] });
    },
    onError: (e: unknown) => {
      setMsg('');
      const ex = e as { response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || 'Could not link patient.');
    },
  });

  const openLinkModal = (b: TestBookingItem) => {
    const prefill = b.guestPhone || '';
    setLinkingBooking(b);
    setPatientSearchQuery(prefill);
    setSubmittedSearch(prefill);
    setErr('');
    setMsg('');
  };

  const bookingsQ = useQuery<TestBookingItem[]>({
    queryKey: ['staff-test-bookings', tab, dateFilter, deptFilter],
    queryFn: () =>
      testBookingsApi.list({
        source: tab,
        date: dateFilter || undefined,
        department: deptFilter || undefined,
      }),
    refetchInterval: 15_000,
  });

  const catalogQ = useQuery<TestCatalogItem[]>({
    queryKey: ['staff-test-catalog'],
    queryFn: () => testBookingsApi.getCatalog(),
    enabled: isAdminOrRec,
  });

  const refreshBookings = () => {
    qc.invalidateQueries({ queryKey: ['staff-test-bookings'] });
  };

  const actionMut = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'check-in' | 'start' | 'complete' | 'cancel' }) => {
      if (action === 'check-in') return testBookingsApi.checkIn(id);
      if (action === 'start') return testBookingsApi.start(id);
      if (action === 'complete') return testBookingsApi.complete(id);
      return testBookingsApi.cancel(id);
    },
    onSuccess: (updated: TestBookingItem) => {
      setErr('');
      setMsg(
        `Updated #${updated.id} (${updated.testName}) → ${updated.status}` +
          (updated.formattedToken ? ` · Token #${updated.formattedToken}` : ''),
      );
      refreshBookings();
    },
    onError: (e: unknown) => {
      const detail = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
      setErr(detail?.detail || detail?.error || (e instanceof Error ? e.message : 'Action failed'));
      setMsg('');
    },
  });

  const walkInMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!walkInCatalogId) {
        return Promise.reject(new Error('Please choose a test or package'));
      }
      return testBookingsApi.createWalkIn({
        uhid: walkInUhid.trim(),
        catalogId: Number(walkInCatalogId),
        bookingDate: walkInDate,
        notes: walkInNotes.trim() || undefined,
      });
    },
    onSuccess: (created: TestBookingItem) => {
      setErr('');
      setMsg(
        `Booked ${created.testName} for ${created.patientUhid || walkInUhid} on ${created.bookingDate}` +
          (created.formattedToken ? ` · Token #${created.formattedToken}` : '') +
          ' (Pay at the counter)',
      );
      setWalkInUhid('');
      setWalkInNotes('');
      setWalkInOpen(false);
      setTab('DIRECT');
      refreshBookings();
    },
    onError: (e: unknown) => {
      const detail = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
      setErr(detail?.detail || detail?.error || (e instanceof Error ? e.message : 'Walk-in booking failed'));
      setMsg('');
    },
  });

  const rows = Array.isArray(bookingsQ.data) ? bookingsQ.data : [];
  const catalog = Array.isArray(catalogQ.data) ? catalogQ.data : [];
  const selectedWalkInItem = catalog.find((c) => String(c.id) === walkInCatalogId);

  return (
    <div className="space-y-4">
      <ServerWakeupBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold m-0 inline-flex items-center gap-2">
            <ClipboardCheck size={20} style={{ color: 'var(--accent)' }} />
            Test Appointments &amp; Checkups
          </h1>
          <p className="text-xs m-0 mt-1" style={{ color: 'var(--muted)' }}>
            Manage direct diagnostic bookings and doctor-referred lab/imaging orders. Pay at the counter.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn ghost text-xs inline-flex items-center gap-1" onClick={refreshBookings}>
            <RefreshCw size={14} /> Refresh
          </button>
          {isAdminOrRec && (
            <button
              type="button"
              className="btn primary text-xs inline-flex items-center gap-1"
              onClick={() => setWalkInOpen((v) => !v)}
            >
              <Plus size={14} /> Walk-in Booking
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="card text-xs font-medium" style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
          {msg}
        </div>
      )}
      {err && (
        <div className="card text-xs font-medium text-red-700 bg-red-50 border-red-200">
          {err}
        </div>
      )}

      {walkInOpen && isAdminOrRec && (
        <form onSubmit={(e) => walkInMut.mutate(e)} className="card space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold m-0">Create Walk-In Direct Test Booking</h2>
            <button type="button" className="btn ghost text-xs" onClick={() => setWalkInOpen(false)}>Close</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium block mb-1" htmlFor="tb-walkin-uhid">Patient UHID *</label>
              <input
                id="tb-walkin-uhid"
                className="input w-full"
                placeholder="e.g. NEW2026000001"
                value={walkInUhid}
                onChange={(e) => setWalkInUhid(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="text-xs font-medium block mb-1" htmlFor="tb-walkin-test">Test / Checkup Package *</label>
              <select
                id="tb-walkin-test"
                className="input w-full"
                value={walkInCatalogId}
                onChange={(e) => setWalkInCatalogId(e.target.value)}
                required
              >
                <option value="">Select test or package…</option>
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.department}) — INR {c.price}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium block mb-1" htmlFor="tb-walkin-date">Booking Date *</label>
              <input
                id="tb-walkin-date"
                type="date"
                className="input w-full"
                min={todayIstIso()}
                max={maxIstIso(30)}
                value={walkInDate}
                onChange={(e) => setWalkInDate(e.target.value)}
                required
              />
            </div>
          </div>
          {selectedWalkInItem?.preparationInstructions && (
            <div className="text-xs rounded-md p-2" style={{ background: 'var(--bg)' }}>
              <strong>Preparation:</strong> {selectedWalkInItem.preparationInstructions} ·{' '}
              <strong>Fee:</strong> INR {selectedWalkInItem.price} (Pay at the counter)
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <input
              className="input flex-1 min-w-[200px]"
              placeholder="Optional notes (e.g. Walk-in fasting confirmed)"
              value={walkInNotes}
              onChange={(e) => setWalkInNotes(e.target.value)}
            />
            <button type="submit" className="btn primary text-xs" disabled={walkInMut.isPending}>
              {walkInMut.isPending ? 'Booking…' : 'Issue Test Token'}
            </button>
          </div>
        </form>
      )}

      {/* Link Guest Booking to Registered Patient */}
      {linkingBooking && isAdminOrRec && (
        <div className="card space-y-3 border-amber-300" style={{ borderColor: '#f59e0b' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold m-0">Link Guest Booking to Registered Patient</h2>
              <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
                {linkingBooking.guestName || 'Guest'} · Phone: <span className="font-mono">{linkingBooking.guestPhone || '—'}</span> ·{' '}
                {linkingBooking.testName} ({linkingBooking.bookingDate})
              </p>
            </div>
            <button type="button" className="btn ghost text-xs" onClick={() => setLinkingBooking(null)}>
              Close
            </button>
          </div>

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSubmittedSearch(patientSearchQuery.trim());
            }}
          >
            <input
              className="input text-xs flex-1 min-w-[220px]"
              placeholder="Search patient by phone or UHID…"
              value={patientSearchQuery}
              onChange={(e) => setPatientSearchQuery(e.target.value)}
            />
            <button type="submit" className="btn text-xs inline-flex items-center gap-1">
              <Search size={13} />
              <span>Search</span>
            </button>
            <Link to="/app/patients" className="btn ghost text-xs inline-flex items-center gap-1">
              <UserPlus size={13} />
              <span>Register New Patient</span>
            </Link>
          </form>

          {patientSearchQ.isLoading ? (
            <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>Searching patients…</p>
          ) : (patientSearchQ.data ?? []).length === 0 ? (
            <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
              No matching patient found for “{submittedSearch}”. Register a new patient first, then search again.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {(patientSearchQ.data ?? []).map((pt) => (
                <div
                  key={pt.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div>
                    <span className="font-semibold">{`${pt.firstName || ''} ${pt.lastName || ''}`.trim() || pt.uhid}</span>{' '}
                    <span className="font-mono" style={{ color: 'var(--muted)' }}>· {pt.uhid}</span>
                    {pt.phone && <span className="font-mono ml-2" style={{ color: 'var(--muted)' }}>{pt.phone}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="btn ghost text-xs"
                      disabled={linkPatientMut.isPending}
                      onClick={() => linkPatientMut.mutate({ bookingId: linkingBooking.id, patientId: pt.id, alsoCheckIn: false })}
                    >
                      Link only
                    </button>
                    <button
                      type="button"
                      className="btn primary text-xs"
                      disabled={linkPatientMut.isPending}
                      onClick={() => linkPatientMut.mutate({ bookingId: linkingBooking.id, patientId: pt.id, alsoCheckIn: true })}
                    >
                      Link &amp; Check in
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tabs + Filters */}
      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!isDoctorOnly && (
              <button
                type="button"
                className={`btn text-xs ${tab === 'DIRECT' ? 'primary' : 'ghost'}`}
                onClick={() => setTab('DIRECT')}
              >
                Direct bookings
              </button>
            )}
            <button
              type="button"
              className={`btn text-xs ${tab === 'DOCTOR_REFERRAL' ? 'primary' : 'ghost'}`}
              onClick={() => setTab('DOCTOR_REFERRAL')}
            >
              Doctor referrals
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Filter by date"
              className="input text-xs"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            />
            {dateFilter && (
              <button type="button" className="btn ghost text-xs" onClick={() => setDateFilter('')}>
                All dates
              </button>
            )}
            <select
              aria-label="Filter by department"
              className="input text-xs"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
            >
              <option value="">All allowed departments</option>
              {isLab && <option value="LAB">LAB</option>}
              {isLab && <option value="HEALTH_CHECKUP">HEALTH_CHECKUP</option>}
              {isRad && <option value="RADIOLOGY">RADIOLOGY</option>}
            </select>
          </div>
        </div>

        {bookingsQ.isLoading ? (
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>Loading test appointments…</p>
        ) : bookingsQ.isError ? (
          <p className="text-sm m-0 text-red-700">Unable to load test appointments.</p>
        ) : rows.length === 0 ? (
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            No {tab === 'DIRECT' ? 'direct bookings' : 'doctor referrals'} found for the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                  <th className="py-2 pr-3">Token</th>
                  <th className="py-2 pr-3">Patient</th>
                  <th className="py-2 pr-3">UHID</th>
                  <th className="py-2 pr-3">Test / Package</th>
                  <th className="py-2 pr-3">Department</th>
                  <th className="py-2 pr-3">Date</th>
                  {tab === 'DOCTOR_REFERRAL' && <th className="py-2 pr-3">Referring Doctor</th>}
                  <th className="py-2 pr-3">Status</th>
                  {!isDoctorOnly && <th className="py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id} className="border-b" style={{ borderColor: 'var(--border)' }}>
                    <td className="py-2.5 pr-3 font-mono font-semibold">
                      <div>
                        {b.formattedToken ? `#${b.formattedToken}` : <span style={{ color: 'var(--muted)' }}>Pending</span>}
                      </div>
                      {b.bookingReference && (
                        <div className="text-[10px] font-normal" style={{ color: 'var(--muted)' }}>
                          {b.bookingReference}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{b.patientName || b.guestName || '—'}</div>
                      {b.isGuest && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                            Guest, not registered
                          </span>
                          {b.guestPhone && (
                            <span className="font-mono text-[11px]" style={{ color: 'var(--muted)' }}>
                              {b.guestPhone}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{b.patientUhid || (b.isGuest ? 'Guest' : '—')}</td>
                    <td className="py-2.5 pr-3">{b.testName}</td>
                    <td className="py-2.5 pr-3">{b.department}</td>
                    <td className="py-2.5 pr-3 font-mono">{b.bookingDate}</td>
                    {tab === 'DOCTOR_REFERRAL' && (
                      <td className="py-2.5 pr-3">{b.referredByDoctorName || 'Clinician'}</td>
                    )}
                    <td className="py-2.5 pr-3">
                      <span className={statusChip(b.status)}>{b.status}</span>
                    </td>
                    {!isDoctorOnly && (
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        {b.status === 'BOOKED' && b.isGuest && (
                          isAdminOrRec ? (
                            <button
                              type="button"
                              className="btn primary text-xs inline-flex items-center gap-1"
                              onClick={() => openLinkModal(b)}
                            >
                              <Link2 size={12} />
                              <span>Link Patient</span>
                            </button>
                          ) : (
                            <span className="text-[11px] font-medium" style={{ color: 'var(--warn-fg)' }}>
                              Link at Reception
                            </span>
                          )
                        )}
                        {b.status === 'BOOKED' && !b.isGuest && (
                          <button
                            type="button"
                            className="btn ghost text-xs"
                            disabled={actionMut.isPending}
                            onClick={() => actionMut.mutate({ id: b.id, action: 'check-in' })}
                          >
                            Check in
                          </button>
                        )}
                        {b.status === 'CHECKED_IN' && (
                          <button
                            type="button"
                            className="btn ghost text-xs"
                            disabled={actionMut.isPending}
                            onClick={() => actionMut.mutate({ id: b.id, action: 'start' })}
                          >
                            Start
                          </button>
                        )}
                        {(b.status === 'CHECKED_IN' || b.status === 'IN_PROGRESS') && (
                          <button
                            type="button"
                            className="btn ghost text-xs"
                            disabled={actionMut.isPending}
                            onClick={() => actionMut.mutate({ id: b.id, action: 'complete' })}
                          >
                            Complete
                          </button>
                        )}
                        {(b.status === 'BOOKED' || b.status === 'CHECKED_IN' || b.status === 'IN_PROGRESS') && (
                          <button
                            type="button"
                            className="btn ghost text-xs text-red-700"
                            disabled={actionMut.isPending}
                            onClick={() => actionMut.mutate({ id: b.id, action: 'cancel' })}
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
