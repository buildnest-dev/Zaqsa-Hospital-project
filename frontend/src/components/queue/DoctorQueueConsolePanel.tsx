import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queueApi } from '../../lib/api';
import { canAccessRoute } from '../../lib/roles';
import { useAuth } from '../../contexts/AuthContext';
import {
  extractApiError,
  type DoctorTodayQueueResponse,
  type QueueSessionStatus,
  type QueueTokenItem,
  type SessionQueueView,
} from './types';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  SkipForward,
  StopCircle,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';

interface DoctorOption {
  id: number;
  fullName: string;
}

interface Props {
  doctors: DoctorOption[];
  selectedDoctorId: number;
  onSelectDoctor: (doctorId: number) => void;
  canChangeDoctor: boolean;
  canManageConsult: boolean;
  canCancel: boolean;
}

function pickDefaultSessionId(sessions: SessionQueueView[]): number | null {
  const running = sessions.find((s) => s.status === 'RUNNING');
  if (running) return running.id;
  const openNonClosed = sessions.find((s) => s.status !== 'CLOSED');
  return openNonClosed ? openNonClosed.id : (sessions[0]?.id ?? null);
}

function sessionStatusBadge(status: QueueSessionStatus): string {
  switch (status) {
    case 'RUNNING':
      return 'chip ok';
    case 'PAUSED':
      return 'chip warn';
    case 'CLOSED':
      return 'chip bad';
    default:
      return 'tag';
  }
}

export default function DoctorQueueConsolePanel({
  doctors,
  selectedDoctorId,
  onSelectDoctor,
  canChangeDoctor,
  canManageConsult,
  canCancel,
}: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const canEmr = canAccessRoute(user?.roles, '/emr');

  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [skippedOpen, setSkippedOpen] = useState(false);
  const [err, setErr] = useState('');

  const { data: queueData, isLoading } = useQuery<DoctorTodayQueueResponse>({
    queryKey: ['queue-doctor-today', selectedDoctorId],
    queryFn: () => queueApi.getDoctorToday(selectedDoctorId),
    enabled: selectedDoctorId > 0,
    refetchInterval: 5_000,
    retry: false,
  });

  const sessions = useMemo(() => queueData?.sessions ?? [], [queueData?.sessions]);

  useEffect(() => {
    if (sessions.length === 0) {
      setSelectedSessionId((prev) => (prev === null ? prev : null));
      return;
    }
    if (!selectedSessionId || !sessions.some((s) => s.id === selectedSessionId)) {
      setSelectedSessionId(pickDefaultSessionId(sessions));
    }
  }, [sessions, selectedSessionId]);

  const activeSession = sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null;

  const invalidateQueue = () => {
    qc.invalidateQueries({ queryKey: ['queue-doctor-today', selectedDoctorId] });
    qc.invalidateQueries({ queryKey: ['queue-today-summary'] });
  };

  const sessionMut = useMutation({
    mutationFn: ({ sessionId, status }: { sessionId: number; status: QueueSessionStatus }) =>
      queueApi.updateSessionStatus(selectedDoctorId, sessionId, status),
    onSuccess: () => {
      setErr('');
      invalidateQueue();
    },
    onError: (e: unknown) => setErr(extractApiError(e, 'Could not update queue session state.')),
  });

  const actionMut = useMutation({
    mutationFn: async ({
      kind,
      tokenId,
      sessionId,
    }: {
      kind: 'call' | 'complete' | 'completeNext' | 'skip' | 'recall' | 'cancel';
      tokenId?: number;
      sessionId?: number;
    }) => {
      switch (kind) {
        case 'call':
          return queueApi.callToken(tokenId!);
        case 'complete':
          return queueApi.completeToken(tokenId!);
        case 'completeNext':
          return queueApi.completeAndCallNext(selectedDoctorId, sessionId!);
        case 'skip':
          return queueApi.skipToken(tokenId!);
        case 'recall':
          return queueApi.recallToken(tokenId!);
        case 'cancel':
          return queueApi.cancelToken(tokenId!);
      }
    },
    onSuccess: () => {
      setErr('');
      invalidateQueue();
    },
    onError: (e: unknown) => setErr(extractApiError(e, 'Queue action could not be completed.')),
  });

  const busy = sessionMut.isPending || actionMut.isPending;
  const activeDoctor = doctors.find((d) => d.id === selectedDoctorId);
  const doctorTitle = activeDoctor?.fullName || `Doctor #${selectedDoctorId}`;

  return (
    <div className="space-y-5">
      {/* Top Bar: Doctor, Date, Session Tabs, Session Controls */}
      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="tag">Doctor Queue Console · Auto-refresh 5s</span>
            <h2 className="text-[20px] font-medium mt-2 mb-0">
              {doctorTitle} · {queueData?.date ?? 'Today'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={`/display/${selectedDoctorId}`}
              target="_blank"
              className="btn ghost text-xs"
            >
              TV Display
            </Link>

            {canChangeDoctor && doctors.length > 0 && (
              <div className="field min-w-[220px]">
                <label htmlFor="console-doc-select">Doctor queue</label>
                <select
                  id="console-doc-select"
                  value={String(selectedDoctorId)}
                  onChange={(e) => {
                    setSelectedSessionId(null);
                    onSelectDoctor(Number(e.target.value));
                  }}
                >
                  {doctors.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Session Tabs + Controls */}
        {sessions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="OPD Sessions">
              {sessions.map((s) => {
                const isSelected = activeSession?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedSessionId(s.id)}
                    className={clsx('px-3.5 py-2 text-xs font-medium cursor-pointer flex items-center gap-2')}
                    style={{
                      borderRadius: 'var(--radius)',
                      border: `1px solid ${isSelected ? 'var(--green-700)' : 'var(--line)'}`,
                      background: isSelected ? 'var(--green-700)' : 'var(--mint-50)',
                      color: isSelected ? '#ffffff' : 'var(--ink)',
                    }}
                  >
                    <span>
                      {s.label || 'OPD'} ({s.startTime.slice(0, 5)}–{s.endTime.slice(0, 5)})
                    </span>
                    <span
                      className="px-1.5 py-0.5 text-[10px] rounded"
                      style={{
                        background: isSelected ? 'rgba(255,255,255,0.2)' : 'var(--mint-100)',
                        color: isSelected ? '#ffffff' : 'var(--green-700)',
                      }}
                    >
                      {s.status}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeSession && canManageConsult && (
              <div className="flex flex-wrap gap-2">
                {activeSession.status !== 'RUNNING' && activeSession.status !== 'CLOSED' && (
                  <button
                    type="button"
                    className="btn text-xs"
                    disabled={busy}
                    onClick={() => sessionMut.mutate({ sessionId: activeSession.id, status: 'RUNNING' })}
                  >
                    <PlayCircle size={15} /> Start queue
                  </button>
                )}
                {activeSession.status === 'RUNNING' && (
                  <button
                    type="button"
                    className="btn ghost text-xs"
                    disabled={busy}
                    onClick={() => sessionMut.mutate({ sessionId: activeSession.id, status: 'PAUSED' })}
                  >
                    <PauseCircle size={15} /> Pause
                  </button>
                )}
                {activeSession.status !== 'CLOSED' && (
                  <button
                    type="button"
                    className="btn ghost text-xs"
                    style={{ borderColor: 'var(--alert)', color: 'var(--alert)' }}
                    disabled={busy}
                    onClick={() => sessionMut.mutate({ sessionId: activeSession.id, status: 'CLOSED' })}
                  >
                    <StopCircle size={15} /> Close
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {err && (
        <div role="alert" className="px-4 py-3 text-sm" style={{ borderRadius: 'var(--radius)', border: '1px solid var(--alert)', background: 'var(--alert-bg)', color: 'var(--alert)' }}>
          {err}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <div className="skeleton-mint h-40" />
          <div className="skeleton-mint h-48" />
        </div>
      ) : !activeSession ? (
        <div className="empty-mint space-y-2">
          <p className="text-sm font-medium m-0">No OPD session scheduled today for {doctorTitle}.</p>
          <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
            Configure weekly sessions under the OPD Timings tab to open a daily queue automatically.
          </p>
        </div>
      ) : (
        <>
          {activeSession.sessionEndedWithWaitingCount > 0 && (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-3 text-sm font-medium"
              style={{ borderRadius: 'var(--radius)', border: '1px solid var(--warn-fg)', background: 'var(--warn-bg)', color: 'var(--warn-fg)' }}
            >
              <AlertTriangle size={17} className="shrink-0" />
              <span>
                Session time is over, {activeSession.sessionEndedWithWaitingCount} patient(s) are still waiting.
              </span>
            </div>
          )}

          {/* Big Now in Chamber Card */}
          <div
            className="card p-6"
            style={{
              background: activeSession.nowInChamber ? 'var(--mint-100)' : '#ffffff',
              borderColor: activeSession.nowInChamber ? 'var(--green-700)' : 'var(--line)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-5">
                <div
                  className="px-5 py-3 text-center shrink-0"
                  style={{
                    background: activeSession.nowInChamber ? 'var(--green-700)' : 'var(--mint-50)',
                    color: activeSession.nowInChamber ? '#ffffff' : 'var(--muted)',
                    borderRadius: 'var(--radius)',
                    border: '1px solid var(--line)',
                    minWidth: 108,
                  }}
                >
                  <div className="text-[11px] uppercase tracking-wider opacity-85">Chamber</div>
                  <div className="text-4xl font-semibold tabular-nums leading-tight">
                    {activeSession.nowInChamber ? activeSession.nowInChamber.formattedToken : '--'}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className={sessionStatusBadge(activeSession.status)}>{activeSession.status}</span>
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>
                      Completed today: <b>{activeSession.completedCount}</b> · Est. {activeSession.estimatedAvgMinutes} min/pt
                    </span>
                  </div>
                  {activeSession.nowInChamber ? (
                    <>
                      <h3 className="text-xl font-semibold mt-1.5 mb-0">
                        {activeSession.nowInChamber.patientName || activeSession.nowInChamber.patientUhid}
                      </h3>
                      <div className="text-xs font-mono mt-0.5" style={{ color: 'var(--green-700)' }}>
                        {activeSession.nowInChamber.patientUhid}
                      </div>
                      {activeSession.nowInChamber.chiefComplaint && (
                        <div className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
                          Note: {activeSession.nowInChamber.chiefComplaint}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-base font-medium mt-2" style={{ color: 'var(--muted)' }}>
                      No patient currently in chamber
                    </div>
                  )}
                </div>
              </div>

              {canManageConsult && (
                <div className="flex flex-wrap gap-2">
                  {activeSession.nowInChamber && canEmr && (
                    <Link
                      to={`/app/emr?uhid=${encodeURIComponent(activeSession.nowInChamber.patientUhid)}`}
                      className="btn ghost"
                    >
                      <FileText size={15} /> Open EMR
                    </Link>
                  )}

                  {activeSession.nowInChamber && (
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      onClick={() =>
                        actionMut.mutate({ kind: 'complete', tokenId: activeSession.nowInChamber!.id })
                      }
                    >
                      <CheckCircle2 size={15} /> Complete
                    </button>
                  )}

                  {(activeSession.nowInChamber || activeSession.waiting.length > 0) && (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        actionMut.mutate({ kind: 'completeNext', sessionId: activeSession.id })
                      }
                    >
                      <SkipForward size={15} />{' '}
                      {activeSession.nowInChamber ? 'Complete & Call Next' : 'Call Next'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Next & Get Ready Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <PreviewSlotCard title="Next" token={activeSession.next ?? null} />
            <PreviewSlotCard title="Get ready" token={activeSession.getReady ?? null} />
          </div>

          {/* Waiting Queue Table */}
          <section className="space-y-3">
            <h3 className="sec-title m-0">Waiting queue ({activeSession.waiting.length})</h3>
            {activeSession.waiting.length === 0 ? (
              <div className="empty-mint">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No patients waiting in this session.
                </p>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Token</th>
                      <th>Patient</th>
                      <th>Source</th>
                      <th>Wait</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeSession.waiting.map((t) => (
                      <tr key={t.id}>
                        <td className="font-mono text-base font-semibold" style={{ color: 'var(--green-700)' }}>
                          {t.formattedToken}
                        </td>
                        <td>
                          <div className="font-medium">{t.patientName || t.patientUhid}</div>
                          <div className="text-xs font-mono" style={{ color: 'var(--muted)' }}>
                            {t.patientUhid}
                          </div>
                        </td>
                        <td>
                          <span className="tag">{t.source === 'SELF' ? 'self' : 'reception'}</span>
                        </td>
                        <td className="tabular-nums text-xs" style={{ color: 'var(--muted)' }}>
                          {t.waitMinutes != null ? `${t.waitMinutes} min` : '0 min'}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canManageConsult && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy || Boolean(activeSession.nowInChamber)}
                                  title={activeSession.nowInChamber ? 'Complete current consultation first' : 'Call into chamber'}
                                  onClick={() => actionMut.mutate({ kind: 'call', tokenId: t.id })}
                                  className="btn px-3 py-1.5 text-xs"
                                >
                                  Call this one
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => actionMut.mutate({ kind: 'skip', tokenId: t.id })}
                                  className="btn ghost px-3 py-1.5 text-xs"
                                >
                                  Skip
                                </button>
                              </>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => actionMut.mutate({ kind: 'cancel', tokenId: t.id })}
                                className="btn ghost px-3 py-1.5 text-xs"
                                style={{ borderColor: 'var(--alert)', color: 'var(--alert)' }}
                              >
                                <XCircle size={13} /> Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Collapsible Skipped List */}
          <section className="card space-y-3">
            <button
              type="button"
              onClick={() => setSkippedOpen((v) => !v)}
              className="w-full flex items-center justify-between text-left bg-transparent border-0 cursor-pointer p-0"
            >
              <span className="font-medium text-sm">
                Skipped patients ({activeSession.skipped.length})
              </span>
              {skippedOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>

            {skippedOpen && (
              activeSession.skipped.length === 0 ? (
                <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                  No skipped tokens in this session.
                </p>
              ) : (
                <div className="t-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Token</th>
                        <th>Patient</th>
                        <th>Source</th>
                        <th className="text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSession.skipped.map((t) => (
                        <tr key={t.id}>
                          <td className="font-mono font-semibold">{t.formattedToken}</td>
                          <td>
                            <div className="font-medium">{t.patientName || t.patientUhid}</div>
                            <div className="text-xs font-mono" style={{ color: 'var(--muted)' }}>
                              {t.patientUhid}
                            </div>
                          </td>
                          <td>
                            <span className="tag">{t.source === 'SELF' ? 'self' : 'reception'}</span>
                          </td>
                          <td className="text-right">
                            <div className="inline-flex gap-1.5">
                              {canManageConsult && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => actionMut.mutate({ kind: 'recall', tokenId: t.id })}
                                  className="btn ghost px-3 py-1.5 text-xs"
                                >
                                  <RotateCcw size={13} /> Recall
                                </button>
                              )}
                              {canCancel && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => actionMut.mutate({ kind: 'cancel', tokenId: t.id })}
                                  className="btn ghost px-3 py-1.5 text-xs"
                                  style={{ borderColor: 'var(--alert)', color: 'var(--alert)' }}
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        </>
      )}
    </div>
  );
}

function PreviewSlotCard({ title, token }: { title: string; token: QueueTokenItem | null }) {
  return (
    <div className="card flex items-center justify-between gap-4">
      <div>
        <span className="tag">{title}</span>
        {token ? (
          <>
            <div className="font-semibold mt-2">{token.patientName || token.patientUhid}</div>
            <div className="text-xs font-mono" style={{ color: 'var(--muted)' }}>
              {token.patientUhid} · {token.source === 'SELF' ? 'self' : 'reception'}
            </div>
          </>
        ) : (
          <div className="text-sm mt-2" style={{ color: 'var(--muted)' }}>
            No patient in this position
          </div>
        )}
      </div>
      <div
        className="text-3xl font-semibold tabular-nums px-4 py-2"
        style={{
          background: token ? 'var(--mint-100)' : 'var(--mint-50)',
          color: token ? 'var(--green-700)' : 'var(--muted)',
          borderRadius: 'var(--radius)',
        }}
      >
        {token ? token.formattedToken : '--'}
      </div>
    </div>
  );
}
