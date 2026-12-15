import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { patientApi, queueApi } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { PatientRegistrationForm } from '../patients/PatientRegistrationForm';
import type { PatientRow, RegistrationConfig } from '../patients/types';
import {
  extractApiError,
  type DoctorTodayQueueResponse,
  type QueueTokenItem,
  type SessionQueueView,
} from './types';
import TokenPrintSlip from './TokenPrintSlip';
import { CheckCircle2, Search, Ticket, UserPlus } from 'lucide-react';

interface DoctorOption {
  id: number;
  fullName: string;
  departmentId?: number;
}

interface PatientMatch {
  id: string;
  uhid: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

interface Props {
  doctors: DoctorOption[];
  initialUhid?: string;
}

function pickDefaultSession(sessions: SessionQueueView[]): string {
  const running = sessions.find((s) => s.status === 'RUNNING');
  if (running) return String(running.id);
  const openNonClosed = sessions.find((s) => s.status !== 'CLOSED');
  return openNonClosed ? String(openNonClosed.id) : sessions[0] ? String(sessions[0].id) : '';
}

export default function ReceptionIssueTokenPanel({ doctors, initialUhid = '' }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const [patientQuery, setPatientQuery] = useState(initialUhid);
  const [matches, setMatches] = useState<PatientMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [showRegister, setShowRegister] = useState(false);

  const [selectedPatient, setSelectedPatient] = useState<PatientMatch | null>(null);
  const [doctorId, setDoctorId] = useState<string>(() => (doctors[0] ? String(doctors[0].id) : ''));
  const [sessionId, setSessionId] = useState<string>('');
  const [chiefComplaint, setChiefComplaint] = useState('');

  const [err, setErr] = useState('');
  const [issuedToken, setIssuedToken] = useState<QueueTokenItem | null>(null);

  const { data: regConfig } = useQuery<RegistrationConfig>({
    queryKey: ['patient-reg-config'],
    queryFn: () => patientApi.getConfig(),
    retry: false,
  });

  useEffect(() => {
    if (!doctorId && doctors.length > 0) {
      setDoctorId(String(doctors[0].id));
    }
  }, [doctors, doctorId]);

  useEffect(() => {
    if (!initialUhid.trim()) return;
    setPatientQuery(initialUhid.trim().toUpperCase());
    let active = true;
    patientApi
      .getByUhid(initialUhid.trim().toUpperCase())
      .then((p) => {
        if (active && p?.uhid) {
          setSelectedPatient({
            id: p.id,
            uhid: p.uhid,
            firstName: p.firstName,
            lastName: p.lastName,
            phone: p.phone,
          });
        }
      })
      .catch(() => { /* ignore prefill miss */ });
    return () => {
      active = false;
    };
  }, [initialUhid]);

  const numericDocId = Number(doctorId || 0);
  const { data: docToday, isLoading: loadingSessions } = useQuery<DoctorTodayQueueResponse>({
    queryKey: ['queue-doctor-today', numericDocId],
    queryFn: () => queueApi.getDoctorToday(numericDocId),
    enabled: numericDocId > 0,
    refetchInterval: 10_000,
    retry: false,
  });

  const sessions = useMemo(() => docToday?.sessions ?? [], [docToday?.sessions]);

  useEffect(() => {
    if (sessions.length === 0) {
      setSessionId((prev) => (prev === '' ? prev : ''));
      return;
    }
    if (!sessionId || !sessions.some((s) => String(s.id) === sessionId)) {
      setSessionId(pickDefaultSession(sessions));
    }
  }, [sessions, sessionId]);

  const handlePatientSearch = async () => {
    if (!patientQuery.trim()) return;
    setSearching(true);
    setErr('');
    try {
      const q = patientQuery.trim();
      const page = await patientApi.search(q, 0, 15);
      const list = Array.isArray(page?.content) ? (page.content as PatientMatch[]) : [];
      setMatches(list);
      if (list.length === 1) {
        setSelectedPatient(list[0]);
      } else if (list.length === 0) {
        setErr(`No patient matched "${q}". You can register a new patient below.`);
      }
    } catch (e: unknown) {
      setErr(extractApiError(e, 'Patient search failed.'));
    } finally {
      setSearching(false);
    }
  };

  const issueMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedPatient) throw new Error('Select or register a patient first.');
      if (!numericDocId) throw new Error('Choose a doctor.');
      const chosenDoc = doctors.find((d) => d.id === numericDocId);
      const fullName = `${selectedPatient.firstName} ${selectedPatient.lastName}`.trim();
      return queueApi.issueToken({
        doctorId: numericDocId,
        doctorName: chosenDoc?.fullName ?? `Doctor #${numericDocId}`,
        departmentId: chosenDoc?.departmentId ?? 1,
        branchId: String(user?.branchId ?? '1'),
        sessionId: sessionId ? Number(sessionId) : null,
        patientId: selectedPatient.id,
        patientUhid: selectedPatient.uhid,
        patientName: fullName,
        source: 'RECEPTION',
        chiefComplaint: chiefComplaint.trim() || null,
      });
    },
    onSuccess: (token: QueueTokenItem) => {
      setErr('');
      setIssuedToken(token);
      setChiefComplaint('');
      qc.invalidateQueries({ queryKey: ['queue-doctor-today', token.doctorId] });
      qc.invalidateQueries({ queryKey: ['queue-today-summary'] });
    },
    onError: (e: unknown) => {
      setErr(extractApiError(e, 'Unable to issue token.'));
    },
  });

  const handleRegistered = (patient: PatientRow) => {
    setShowRegister(false);
    setErr('');
    setSelectedPatient({
      id: patient.id,
      uhid: patient.uhid,
      firstName: patient.firstName,
      lastName: patient.lastName,
      phone: patient.phone,
    });
    setPatientQuery(patient.uhid);
  };

  return (
    <div className="space-y-6">
      {showRegister && (
        <PatientRegistrationForm
          config={regConfig}
          onSuccess={handleRegistered}
          onOpenExisting={async (id) => {
            try {
              const p = await patientApi.get(id);
              handleRegistered(p);
            } catch {
              setShowRegister(false);
            }
          }}
          onCancel={() => setShowRegister(false)}
        />
      )}

      <div className="harbor-split items-start">
        <form className="card space-y-5" onSubmit={(e) => issueMut.mutate(e)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="tag">Reception Desk</span>
              <h2 className="text-[19px] font-medium mt-2 mb-0">Issue OPD Queue Token</h2>
            </div>
            <button
              type="button"
              className="btn ghost text-xs"
              onClick={() => setShowRegister((v) => !v)}
            >
              <UserPlus size={14} /> {showRegister ? 'Hide registration' : 'Register new patient'}
            </button>
          </div>

          {err && (
            <div role="alert" className="px-4 py-3 text-sm" style={{ borderRadius: 'var(--radius)', border: '1px solid var(--alert)', background: 'var(--alert-bg)', color: 'var(--alert)' }}>
              {err}
            </div>
          )}

          {/* 1. Patient Search / Selection */}
          <div className="space-y-3">
            <label htmlFor="tok-pat-search" className="text-xs font-medium block">
              1. Find patient by UHID, name, or phone
            </label>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                id="tok-pat-search"
                className="flex-1 min-h-[38px] px-3 text-sm"
                style={{ borderRadius: 'var(--radius)', border: '1px solid var(--line)', background: 'var(--mint-50)' }}
                placeholder="Enter UHID, patient name, or phone"
                value={patientQuery}
                onChange={(e) => setPatientQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handlePatientSearch();
                  }
                }}
              />
              <button
                type="button"
                className="btn ghost shrink-0"
                onClick={handlePatientSearch}
                disabled={searching}
              >
                <Search size={14} /> {searching ? 'Finding…' : 'Find'}
              </button>
            </div>

            {matches.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {matches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedPatient(m)}
                    className="btn ghost text-xs px-3 py-1.5"
                    style={
                      selectedPatient?.id === m.id
                        ? { background: 'var(--mint-100)', borderColor: 'var(--green-700)', color: 'var(--ink)' }
                        : undefined
                    }
                  >
                    <span className="font-mono">{m.uhid}</span> · {m.firstName} {m.lastName}
                    {m.phone ? ` (${m.phone})` : ''}
                  </button>
                ))}
              </div>
            )}

            {selectedPatient && (
              <div
                className="p-3 flex flex-wrap items-center justify-between gap-2 text-sm"
                style={{ background: 'var(--mint-100)', borderRadius: 'var(--radius)', border: '1px solid var(--green-700)' }}
              >
                <div>
                  <span className="font-semibold">{selectedPatient.firstName} {selectedPatient.lastName}</span>
                  <span className="font-mono text-xs ml-2" style={{ color: 'var(--green-700)' }}>
                    {selectedPatient.uhid}
                  </span>
                </div>
                {selectedPatient.phone && (
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>
                    {selectedPatient.phone}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 2. Doctor & Session Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="field">
              <label htmlFor="tok-doctor">2. Doctor</label>
              <select
                id="tok-doctor"
                value={doctorId}
                onChange={(e) => {
                  setDoctorId(e.target.value);
                  setSessionId('');
                }}
                required
              >
                {doctors.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="tok-session">3. OPD Session today</label>
              {loadingSessions ? (
                <div className="skeleton-mint h-9" />
              ) : sessions.length === 0 ? (
                <div className="text-xs px-3 py-2" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', background: 'var(--mint-50)', color: 'var(--muted)' }}>
                  No OPD session configured today for this doctor
                </div>
              ) : (
                <select
                  id="tok-session"
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  required
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {(s.label || 'OPD')} ({s.startTime.slice(0, 5)}–{s.endTime.slice(0, 5)}) · {s.status}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="field">
            <label htmlFor="tok-complaint">Reason / Chief complaint (optional)</label>
            <textarea
              id="tok-complaint"
              rows={2}
              placeholder="Optional note for doctor"
              value={chiefComplaint}
              onChange={(e) => setChiefComplaint(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn w-full"
            disabled={
              issueMut.isPending
              || !selectedPatient
              || sessions.length === 0
              || sessions.find((s) => String(s.id) === sessionId)?.status === 'CLOSED'
            }
          >
            <Ticket size={16} strokeWidth={1.75} />
            <span>{issueMut.isPending ? 'Issuing token…' : 'Issue Token'}</span>
          </button>
          {sessions.find((s) => String(s.id) === sessionId)?.status === 'CLOSED' && (
            <div className="text-xs font-medium" style={{ color: 'var(--alert)' }}>
              Selected OPD session is CLOSED — choose another open session to issue a token.
            </div>
          )}
        </form>

        {/* Right Column: Large Token Card */}
        <aside className="card space-y-4">
          <span className="tag">Issued Token Slip</span>
          {!issuedToken ? (
            <div className="empty-mint">
              <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                Select a patient, doctor, and OPD session to issue a token. The token card will appear here immediately.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-medium no-print" style={{ color: 'var(--green-700)' }}>
                <CheckCircle2 size={18} /> Token Ready
              </div>

              <TokenPrintSlip
                hospitalName={user?.tenantName}
                doctorName={issuedToken.doctorName || `Doctor #${issuedToken.doctorId}`}
                sessionLabel={issuedToken.sessionLabel}
                sessionStartTime={issuedToken.sessionStartTime}
                sessionEndTime={issuedToken.sessionEndTime}
                queueDate={issuedToken.queueDate}
                formattedToken={issuedToken.formattedToken}
                patientName={issuedToken.patientName}
                patientUhid={issuedToken.patientUhid}
              />

              <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs no-print" style={{ borderColor: 'var(--line)' }}>
                <Link to={`/display/${issuedToken.doctorId}`} target="_blank" className="link">
                  Waiting room display
                </Link>
                <Link to="/track" target="_blank" className="link">
                  /track (UHID + last 4 digits)
                </Link>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
