import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { publicApi, queueApi } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { hasAnyRole, isAdminRole, isDoctorRole, isReceptionistOnly } from '../../lib/roles';
import ReceptionIssueTokenPanel from './ReceptionIssueTokenPanel';
import DoctorQueueConsolePanel from './DoctorQueueConsolePanel';
import DoctorOpdTimingsEditor from './DoctorOpdTimingsEditor';
import { RotateCcw } from 'lucide-react';
import clsx from 'clsx';

interface DoctorOption {
  id: number;
  fullName: string;
  departmentId?: number;
}

export default function OpdQueueWorkspace() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const initialUhid = searchParams.get('uhid') ?? '';
  const [demoNotice, setDemoNotice] = useState('');

  const resetDemoMut = useMutation({
    mutationFn: () => queueApi.resetDemoQueue(),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['queue-doctor-today'] }),
        qc.invalidateQueries({ queryKey: ['queue-summary-today'] }),
        qc.invalidateQueries({ queryKey: ['public-doctor-queue-status'] }),
        qc.invalidateQueries({ queryKey: ['public-doctor-display'] }),
      ]);
      setDemoNotice('Demo OPD queue restored to sample snapshot.');
    },
    onError: () => {
      setDemoNotice('Could not reset demo queue right now.');
    },
  });

  const doctorRole = isDoctorRole(user?.roles);
  const adminRole = isAdminRole(user?.roles) || hasAnyRole(user?.roles, ['SUPER_ADMIN']);
  const receptionistOnly = isReceptionistOnly(user?.roles);
  const canManageConsult = adminRole || doctorRole || hasAnyRole(user?.roles, ['NURSE']);
  const canCancel = adminRole || doctorRole || hasAnyRole(user?.roles, ['RECEPTIONIST', 'NURSE']);
  const canIssue = adminRole || doctorRole || hasAnyRole(user?.roles, ['RECEPTIONIST', 'NURSE']);

  const [tab, setTab] = useState<'issue' | 'console' | 'timings'>(() => {
    if (initialUhid && canIssue) return 'issue';
    if (doctorRole && !adminRole) return 'console';
    return 'issue';
  });

  useEffect(() => {
    if (initialUhid && canIssue) {
      setTab('issue');
    }
  }, [initialUhid, canIssue]);

  const { data: catalog } = useQuery<{ doctors?: DoctorOption[] }>({
    queryKey: ['queue-doctors-catalog', user?.tenantId ?? 1, user?.branchId ?? 1],
    queryFn: () => publicApi.getCatalog(user?.tenantId ?? 1, user?.branchId ?? 1),
    retry: false,
  });

  const doctors = useMemo(() => catalog?.doctors ?? [], [catalog?.doctors]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number>(() =>
    doctorRole && user?.id ? Number(user.id) : 0,
  );

  useEffect(() => {
    if (doctorRole && user?.id && !adminRole) {
      setSelectedDoctorId(Number(user.id));
    } else if (selectedDoctorId === 0 && doctors.length > 0) {
      setSelectedDoctorId(doctors[0].id);
    }
  }, [doctorRole, adminRole, user?.id, doctors, selectedDoctorId]);

  const effectiveDoctors: DoctorOption[] =
    doctors.length > 0
      ? doctors
      : selectedDoctorId > 0
      ? [{ id: selectedDoctorId, fullName: user?.fullName || `Doctor #${selectedDoctorId}` }]
      : [];

  return (
    <>
      <section className="hero">
        <div className="hero-inner flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="crumb">
              <Link to="/app/dashboard">Home</Link> / OPD Queue
            </div>
            <div className="eyebrow">Session-Based Token Queue</div>
            <h1>OPD Queue &amp; Timings</h1>
            <p>
              Issue daily OPD tokens per doctor session, call patients into chamber, and configure weekly OPD hours.
            </p>
          </div>

          <div
            className="inline-flex max-w-full overflow-x-auto overflow-hidden"
            style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', background: '#ffffff' }}
            role="tablist"
            aria-label="OPD queue workspace sections"
          >
            {canIssue && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'issue'}
                onClick={() => setTab('issue')}
                className={clsx('min-h-[38px] px-4 text-xs font-medium cursor-pointer whitespace-nowrap')}
                style={{
                  background: tab === 'issue' ? 'var(--green-700)' : '#ffffff',
                  color: tab === 'issue' ? '#ffffff' : 'var(--ink)',
                }}
              >
                Issue Token
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'console'}
              onClick={() => setTab('console')}
              className="min-h-[38px] px-4 text-xs font-medium cursor-pointer whitespace-nowrap"
              style={{
                borderLeft: canIssue ? '1px solid var(--line)' : undefined,
                background: tab === 'console' ? 'var(--green-700)' : '#ffffff',
                color: tab === 'console' ? '#ffffff' : 'var(--ink)',
              }}
            >
              Doctor Queue Console
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'timings'}
              onClick={() => setTab('timings')}
              className="min-h-[38px] px-4 text-xs font-medium cursor-pointer whitespace-nowrap"
              style={{
                borderLeft: '1px solid var(--line)',
                background: tab === 'timings' ? 'var(--green-700)' : '#ffffff',
                color: tab === 'timings' ? '#ffffff' : 'var(--ink)',
              }}
            >
              {receptionistOnly ? 'OPD Timings (View)' : 'OPD Timings'}
            </button>
          </div>
        </div>
      </section>

      <div className="page space-y-6">
        {user?.isDemo === true && (canIssue || canManageConsult) && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg border" style={{ background: 'var(--mint-50)', borderColor: 'var(--line)' }}>
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              {demoNotice || 'Demo hospital mode: live queue actions can be restored anytime for presentations.'}
            </span>
            <button
              type="button"
              onClick={() => resetDemoMut.mutate()}
              disabled={resetDemoMut.isPending}
              className="btn ghost py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
            >
              <RotateCcw size={13} />
              <span>{resetDemoMut.isPending ? 'Resetting…' : 'Reset demo queue'}</span>
            </button>
          </div>
        )}

        {tab === 'issue' && canIssue && (
          <ReceptionIssueTokenPanel doctors={effectiveDoctors} initialUhid={initialUhid} />
        )}

        {tab === 'console' && (
          <DoctorQueueConsolePanel
            doctors={effectiveDoctors}
            selectedDoctorId={selectedDoctorId || Number(user?.id || 1)}
            onSelectDoctor={setSelectedDoctorId}
            canChangeDoctor={!doctorRole || adminRole}
            canManageConsult={canManageConsult}
            canCancel={canCancel}
          />
        )}

        {tab === 'timings' && (
          <DoctorOpdTimingsEditor
            doctors={effectiveDoctors}
            selectedDoctorId={selectedDoctorId || Number(user?.id || 1)}
            onSelectDoctor={setSelectedDoctorId}
            canChangeDoctor={!doctorRole || adminRole}
            readOnly={receptionistOnly || (!adminRole && !doctorRole)}
          />
        )}
      </div>
    </>
  );
}
