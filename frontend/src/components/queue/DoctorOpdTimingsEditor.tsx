import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queueApi } from '../../lib/api';
import { extractApiError, type SaveTimingsResponse, type TimingEntry } from './types';
import { AlertTriangle, CheckCircle2, Clock, Plus, Save, Trash2 } from 'lucide-react';

const WEEKDAYS = [
  { value: 1, name: 'Monday' },
  { value: 2, name: 'Tuesday' },
  { value: 3, name: 'Wednesday' },
  { value: 4, name: 'Thursday' },
  { value: 5, name: 'Friday' },
  { value: 6, name: 'Saturday' },
  { value: 7, name: 'Sunday' },
];

interface DoctorOption {
  id: number;
  fullName: string;
  departmentId?: number;
}

interface Props {
  doctors: DoctorOption[];
  selectedDoctorId: number;
  onSelectDoctor?: (doctorId: number) => void;
  canChangeDoctor: boolean;
  readOnly: boolean;
}

const EMPTY_TIMINGS: TimingEntry[] = [];

function toInputTime(t: string): string {
  return t ? t.slice(0, 5) : '09:00';
}

export default function DoctorOpdTimingsEditor({
  doctors,
  selectedDoctorId,
  onSelectDoctor,
  canChangeDoctor,
  readOnly,
}: Props) {
  const qc = useQueryClient();
  const [entries, setEntries] = useState<TimingEntry[]>([]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  const { data: loadedTimings = EMPTY_TIMINGS, isLoading } = useQuery<TimingEntry[]>({
    queryKey: ['queue-timings', selectedDoctorId],
    queryFn: () => queueApi.getTimings(selectedDoctorId),
    enabled: selectedDoctorId > 0,
    retry: false,
  });

  useEffect(() => {
    setEntries(
      loadedTimings.map((t) => ({
        ...t,
        startTime: toInputTime(t.startTime),
        endTime: toInputTime(t.endTime),
        avgMinutes: t.avgMinutes || 10,
        active: t.active !== false,
      })),
    );
    setErr('');
    setMsg('');
    setWarnings([]);
  }, [loadedTimings, selectedDoctorId]);

  const saveMut = useMutation({
    mutationFn: () => {
      const payload = entries.map((e) => ({
        id: e.id ?? null,
        departmentId: e.departmentId ?? null,
        branchId: e.branchId ?? null,
        weekday: e.weekday,
        startTime: e.startTime.length === 5 ? `${e.startTime}:00` : e.startTime,
        endTime: e.endTime.length === 5 ? `${e.endTime}:00` : e.endTime,
        label: e.label?.trim() || null,
        maxTokens: e.maxTokens && Number(e.maxTokens) > 0 ? Number(e.maxTokens) : null,
        avgMinutes: Math.max(1, Number(e.avgMinutes || 10)),
        active: e.active !== false,
      }));
      return queueApi.saveTimings(selectedDoctorId, payload);
    },
    onSuccess: (res: SaveTimingsResponse) => {
      setErr('');
      setWarnings(res.warnings ?? []);
      setMsg('Weekly OPD timings saved.');
      qc.invalidateQueries({ queryKey: ['queue-timings', selectedDoctorId] });
      qc.invalidateQueries({ queryKey: ['queue-doctor-today', selectedDoctorId] });
    },
    onError: (e: unknown) => {
      setMsg('');
      setWarnings([]);
      setErr(extractApiError(e, 'Could not save OPD timings. Check for invalid or overlapping session times.'));
    },
  });

  const addSessionForDay = (weekday: number) => {
    const dayRows = entries.filter((e) => e.weekday === weekday);
    const hasMorning = dayRows.some((r) => r.startTime < '13:00');
    const newRow: TimingEntry = {
      weekday,
      startTime: hasMorning ? '17:00' : '10:00',
      endTime: hasMorning ? '20:00' : '14:00',
      label: hasMorning ? 'Evening' : 'Morning',
      maxTokens: null,
      avgMinutes: 10,
      active: true,
    };
    setEntries((prev) => [...prev, newRow]);
  };

  const updateRow = (index: number, patch: Partial<TimingEntry>) => {
    setEntries((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const removeRow = (index: number) => {
    setEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const activeDoctor = doctors.find((d) => d.id === selectedDoctorId);

  return (
    <section className="card space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="tag">Weekly OPD Schedule</span>
          <h2 className="text-[19px] font-medium mt-2 mb-0 flex items-center gap-2">
            <Clock size={18} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
            <span>
              {activeDoctor ? `${activeDoctor.fullName} — OPD Timings` : `Doctor #${selectedDoctorId} — OPD Timings`}
            </span>
          </h2>
          <p className="text-xs mt-1 mb-0" style={{ color: 'var(--muted)' }}>
            {readOnly
              ? 'Read-only view for reception. Doctors and hospital admins manage OPD session schedules.'
              : 'Configure weekly consultation sessions per day (times use the hospital time zone).'}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {canChangeDoctor && onSelectDoctor && doctors.length > 0 && (
            <div className="field min-w-[220px]">
              <label htmlFor="timing-doc-select">Doctor</label>
              <select
                id="timing-doc-select"
                value={String(selectedDoctorId)}
                onChange={(e) => onSelectDoctor(Number(e.target.value))}
              >
                {doctors.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending || isLoading}
              className="btn"
            >
              <Save size={15} strokeWidth={1.75} />
              <span>{saveMut.isPending ? 'Saving…' : 'Save timings'}</span>
            </button>
          )}
        </div>
      </div>

      {err && (
        <div role="alert" className="px-4 py-3 text-sm" style={{ borderRadius: 'var(--radius)', border: '1px solid var(--alert)', background: 'var(--alert-bg)', color: 'var(--alert)' }}>
          {err}
        </div>
      )}

      {warnings.map((w, idx) => (
        <div key={idx} role="status" className="flex items-center gap-2 px-4 py-3 text-sm" style={{ borderRadius: 'var(--radius)', border: '1px solid var(--warn-fg)', background: 'var(--warn-bg)', color: 'var(--warn-fg)' }}>
          <AlertTriangle size={16} className="shrink-0" />
          <span>{w}</span>
        </div>
      ))}

      {msg && (
        <div role="status" className="flex items-center gap-2 px-4 py-3 text-sm" style={{ borderRadius: 'var(--radius)', border: '1px solid var(--green-700)', background: 'var(--mint-100)', color: 'var(--ink)' }}>
          <CheckCircle2 size={16} className="shrink-0" style={{ color: 'var(--green-700)' }} />
          <span>{msg}</span>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton-mint h-20" />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {WEEKDAYS.map((day) => {
            const indexedRows = entries
              .map((row, idx) => ({ row, idx }))
              .filter(({ row }) => row.weekday === day.value);

            return (
              <div
                key={day.value}
                className="p-4 space-y-3"
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius)',
                  background: indexedRows.length > 0 ? '#ffffff' : 'var(--mint-50)',
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="font-medium text-sm">{day.name}</div>
                  {!readOnly && (
                    <button
                      type="button"
                      className="btn ghost text-xs px-3 py-1.5"
                      onClick={() => addSessionForDay(day.value)}
                    >
                      <Plus size={14} /> Add session
                    </button>
                  )}
                </div>

                {indexedRows.length === 0 ? (
                  <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                    No OPD sessions configured for {day.name}.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {indexedRows.map(({ row, idx }) => (
                      <div
                        key={idx}
                        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end p-3"
                        style={{ background: 'var(--mint-50)', borderRadius: 'var(--radius)', border: '1px solid var(--line)' }}
                      >
                        <div className="field">
                          <label>Label (optional)</label>
                          <input
                            disabled={readOnly}
                            placeholder="Morning / Evening"
                            value={row.label ?? ''}
                            onChange={(e) => updateRow(idx, { label: e.target.value })}
                          />
                        </div>

                        <div className="field">
                          <label>Start time</label>
                          <input
                            type="time"
                            disabled={readOnly}
                            value={row.startTime}
                            onChange={(e) => updateRow(idx, { startTime: e.target.value })}
                            required
                          />
                        </div>

                        <div className="field">
                          <label>End time</label>
                          <input
                            type="time"
                            disabled={readOnly}
                            value={row.endTime}
                            onChange={(e) => updateRow(idx, { endTime: e.target.value })}
                            required
                          />
                        </div>

                        <div className="field">
                          <label>Max tokens (blank = ∞)</label>
                          <input
                            type="number"
                            disabled={readOnly}
                            min={1}
                            placeholder="Unlimited"
                            value={row.maxTokens ?? ''}
                            onChange={(e) =>
                              updateRow(idx, { maxTokens: e.target.value ? Number(e.target.value) : null })
                            }
                          />
                        </div>

                        <div className="field">
                          <label>Avg min / patient</label>
                          <input
                            type="number"
                            disabled={readOnly}
                            min={1}
                            max={180}
                            value={row.avgMinutes}
                            onChange={(e) =>
                              updateRow(idx, { avgMinutes: Math.max(1, Number(e.target.value || 10)) })
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 pb-1">
                          <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={readOnly}
                              checked={row.active !== false}
                              onChange={(e) => updateRow(idx, { active: e.target.checked })}
                            />
                            <span>Active</span>
                          </label>

                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => removeRow(idx)}
                              className="icon-btn"
                              aria-label={`Remove ${day.name} session`}
                              title="Remove session"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
