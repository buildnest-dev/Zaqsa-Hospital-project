import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { insuranceApi, patientApi } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import type { ClaimItem, CoverageItem } from '../patients/PatientCoverageTab';
import { CheckCircle2, FileCheck2, Filter, Plus, ShieldCheck } from 'lucide-react';

interface ClaimWithSplit extends ClaimItem {
  invoiceSplit?: {
    invoiceId: string;
    invoiceNumber: string;
    invoiceStatus: string;
    netAmount: number;
    insurancePortion: number;
    patientPaidPortion: number;
    patientPayableAmount: number;
    balanceDue: number;
  } | null;
}

const CLAIM_STATUSES = [
  'ALL',
  'DRAFT',
  'PREAUTH_SUBMITTED',
  'PREAUTH_APPROVED',
  'PREAUTH_REJECTED',
  'QUERY_RAISED',
  'CLAIM_SUBMITTED',
  'SETTLED',
  'REJECTED',
  'CANCELLED',
];

function statusChipClass(status: string): string {
  switch (status) {
    case 'SETTLED':
    case 'PREAUTH_APPROVED':
      return 'chip ok';
    case 'REJECTED':
    case 'PREAUTH_REJECTED':
    case 'CANCELLED':
      return 'chip bad';
    default:
      return 'chip warn';
  }
}

export function ClaimsTab() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const roles = (user?.roles ?? []).map((r) => r.toUpperCase());
  const isAdmin = roles.includes('HOSPITAL_ADMIN');
  const canCreateOrAdvance = isAdmin || roles.includes('RECEPTIONIST');

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  // Create claim form state
  const [showCreate, setShowCreate] = useState(false);
  const [patSearch, setPatSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState<{ id: string; uhid: string; firstName: string; lastName: string } | null>(null);
  const [claimForm, setClaimForm] = useState({
    coverageId: '',
    requestedAmount: '',
    invoiceId: '',
    referenceNumber: '',
    notes: '',
    submitPreauth: true,
  });

  // Action modal / inline panel state
  const [approveTarget, setApproveTarget] = useState<ClaimWithSplit | null>(null);
  const [approveAmount, setApproveAmount] = useState('');
  const [settleTarget, setSettleTarget] = useState<ClaimWithSplit | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleRef, setSettleRef] = useState('');
  const [settleNotes, setSettleNotes] = useState('');
  const [settleIdempKey, setSettleIdempKey] = useState('');
  const [rejectTarget, setRejectTarget] = useState<ClaimWithSplit | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const claimsQ = useQuery<ClaimWithSplit[]>({
    queryKey: ['insurance-claims', statusFilter],
    queryFn: () => insuranceApi.listClaims(statusFilter === 'ALL' ? undefined : { status: statusFilter }),
    retry: false,
  });

  const patSearchQ = useQuery<{ content: { id: string; uhid: string; firstName: string; lastName: string }[] }>({
    queryKey: ['claims-patient-search', patSearch],
    queryFn: () => patientApi.search(patSearch.trim(), 0, 10),
    enabled: showCreate && patSearch.trim().length >= 2,
  });

  const patCoveragesQ = useQuery<CoverageItem[]>({
    queryKey: ['patient-coverages', selectedPatient?.id],
    queryFn: () => insuranceApi.listPatientCoverages(selectedPatient!.id),
    enabled: Boolean(selectedPatient?.id),
  });

  const onErr = (e: unknown) => {
    const ex = e as { message?: string; response?: { data?: { detail?: string; error?: string } } };
    setErr(ex?.response?.data?.detail || ex?.response?.data?.error || ex?.message || 'Claim request failed');
    setInfo('');
  };

  const createMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedPatient) return Promise.reject(new Error('Select a patient first.'));
      return insuranceApi.createClaim({
        patientId: selectedPatient.id,
        coverageId: Number(claimForm.coverageId),
        requestedAmount: Number(claimForm.requestedAmount),
        invoiceId: claimForm.invoiceId.trim() || null,
        referenceNumber: claimForm.referenceNumber.trim() || null,
        notes: claimForm.notes.trim() || null,
        submitPreauth: claimForm.submitPreauth,
      });
    },
    onSuccess: (created: ClaimWithSplit) => {
      setErr('');
      setInfo(`Claim ${created.claimNumber} created (${created.status}).`);
      setShowCreate(false);
      setClaimForm({ coverageId: '', requestedAmount: '', invoiceId: '', referenceNumber: '', notes: '', submitPreauth: true });
      qc.invalidateQueries({ queryKey: ['insurance-claims'] });
    },
    onError: onErr,
  });

  const transitionMut = useMutation({
    mutationFn: (body: { id: string; status: string; approvedAmount?: number; rejectionReason?: string }) =>
      insuranceApi.transitionClaim(body.id, {
        status: body.status,
        ...(body.approvedAmount !== undefined ? { approvedAmount: body.approvedAmount } : {}),
        ...(body.rejectionReason !== undefined ? { rejectionReason: body.rejectionReason } : {}),
      }),
    onSuccess: (updated: ClaimWithSplit) => {
      setErr('');
      setInfo(`Claim ${updated.claimNumber} updated to ${updated.status}.`);
      setApproveTarget(null);
      setRejectTarget(null);
      setRejectReason('');
      qc.invalidateQueries({ queryKey: ['insurance-claims'] });
    },
    onError: onErr,
  });

  const settleMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!settleTarget) return Promise.reject(new Error('No claim selected'));
      return insuranceApi.settleClaim(settleTarget.id, {
        settledAmount: Number(settleAmount),
        referenceNumber: settleRef.trim() || undefined,
        notes: settleNotes.trim() || undefined,
        idempotencyKey: settleIdempKey,
      });
    },
    onSuccess: (updated: ClaimWithSplit) => {
      setErr('');
      setInfo(`Claim ${updated.claimNumber} settled (INR ${updated.settledAmount}) and recorded in payment ledger.`);
      setSettleTarget(null);
      qc.invalidateQueries({ queryKey: ['insurance-claims'] });
      qc.invalidateQueries({ queryKey: ['billing-ledger'] });
      if (updated.invoiceId) {
        qc.invalidateQueries({ queryKey: ['billing-invoice', updated.invoiceId] });
        qc.invalidateQueries({ queryKey: ['billing-invoice-split', updated.invoiceId] });
      }
    },
    onError: onErr,
  });

  const claims = claimsQ.data ?? [];

  return (
    <div className="space-y-4">
      <div
        className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        style={{ borderRadius: 'var(--radius)', background: 'var(--warn-bg)', border: '1px solid rgba(122, 82, 18, 0.25)', color: 'var(--warn-fg)' }}
      >
        <span className="flex items-center gap-2 font-medium">
          <ShieldCheck size={15} />
          Manual claims &amp; pre-authorization ledger only. Not verified with NHA or any insurer portal.
        </span>
        {canCreateOrAdvance && (
          <button type="button" className="btn" style={{ minHeight: '32px', padding: '4px 12px', fontSize: '12px' }} onClick={() => setShowCreate((v) => !v)}>
            <Plus size={14} /> {showCreate ? 'Close Create Claim' : 'New Claim / Pre-Auth'}
          </button>
        )}
      </div>

      {err && (
        <div role="alert" className="px-4 py-2.5 text-sm" style={{ border: '1px solid var(--alert)', background: 'var(--alert-bg)', color: 'var(--alert)' }}>
          {err}
        </div>
      )}
      {info && (
        <div role="status" className="px-4 py-2.5 text-sm" style={{ border: '1px solid var(--ink)', background: 'var(--green-tint)', color: 'var(--ink)' }}>
          {info}
        </div>
      )}

      {canCreateOrAdvance && showCreate && (
        <form onSubmit={(e) => createMut.mutate(e)} className="card space-y-3">
          <h3 className="text-base font-medium m-0">Create Pre-Authorization or Claim</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="field">
              <label htmlFor="clm-pat-q">1. Find Patient (UHID / Name / Mobile)</label>
              <input
                id="clm-pat-q"
                placeholder="Type at least 2 chars…"
                value={patSearch}
                onChange={(e) => setPatSearch(e.target.value)}
              />
              {(patSearchQ.data?.content ?? []).length > 0 && (
                <div className="mt-1 border rounded max-h-32 overflow-y-auto bg-white" style={{ borderColor: 'var(--line)' }}>
                  {(patSearchQ.data?.content ?? []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-[var(--mint-50)]"
                      onClick={() => {
                        setSelectedPatient(p);
                        setPatSearch(`${p.firstName} ${p.lastName} (${p.uhid})`);
                        setClaimForm((f) => ({ ...f, coverageId: '' }));
                      }}
                    >
                      {p.uhid} — {p.firstName} {p.lastName}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor="clm-cov-sel">2. Patient Coverage *</label>
              <select
                id="clm-cov-sel"
                required
                disabled={!selectedPatient}
                value={claimForm.coverageId}
                onChange={(e) => setClaimForm({ ...claimForm, coverageId: e.target.value })}
              >
                <option value="">Select coverage…</option>
                {(patCoveragesQ.data ?? [])
                  .filter((c) => c.verificationStatus !== 'EXPIRED' && c.verificationStatus !== 'REJECTED')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.providerName} ({c.maskedNumber}) · {c.verificationStatus}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="clm-req-amt">3. Requested Amount (INR) *</label>
              <input
                id="clm-req-amt"
                type="number"
                min="1"
                step="0.01"
                required
                value={claimForm.requestedAmount}
                onChange={(e) => setClaimForm({ ...claimForm, requestedAmount: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="clm-inv-id">Invoice UUID (optional)</label>
              <input id="clm-inv-id" placeholder="Link to issued invoice" value={claimForm.invoiceId} onChange={(e) => setClaimForm({ ...claimForm, invoiceId: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="clm-ref-num">Insurer / PM-JAY Ref #</label>
              <input id="clm-ref-num" value={claimForm.referenceNumber} onChange={(e) => setClaimForm({ ...claimForm, referenceNumber: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="clm-notes">Notes</label>
              <input id="clm-notes" value={claimForm.notes} onChange={(e) => setClaimForm({ ...claimForm, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={claimForm.submitPreauth}
                onChange={(e) => setClaimForm({ ...claimForm, submitPreauth: e.target.checked })}
              />
              Submit pre-authorization immediately (PREAUTH_SUBMITTED)
            </label>
            <button type="submit" className="btn" disabled={createMut.isPending}>
              {createMut.isPending ? 'Creating…' : 'Create Claim'}
            </button>
          </div>
        </form>
      )}

      {approveTarget && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            transitionMut.mutate({ id: approveTarget.id, status: 'PREAUTH_APPROVED', approvedAmount: Number(approveAmount) });
          }}
          className="card space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold m-0">Approve Pre-Auth — {approveTarget.claimNumber}</h4>
            <button type="button" className="btn ghost text-xs" onClick={() => setApproveTarget(null)}>Cancel</button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="field">
              <label htmlFor="ap-amt">Approved Amount (INR, max {approveTarget.requestedAmount})</label>
              <input
                id="ap-amt"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={approveAmount}
                onChange={(e) => setApproveAmount(e.target.value)}
              />
            </div>
            <button type="submit" className="btn" disabled={transitionMut.isPending}>
              Confirm Pre-Auth Approval
            </button>
          </div>
        </form>
      )}

      {settleTarget && isAdmin && (
        <form onSubmit={(e) => settleMut.mutate(e)} className="card space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold m-0 flex items-center gap-2">
              <CheckCircle2 size={16} style={{ color: 'var(--green-700)' }} />
              Record Insurer Settlement — {settleTarget.claimNumber}
            </h4>
            <button type="button" className="btn ghost text-xs" onClick={() => setSettleTarget(null)}>Cancel</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="field">
              <label htmlFor="stl-amt">Settled Amount (INR, max approved {settleTarget.approvedAmount ?? 0}) *</label>
              <input
                id="stl-amt"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={settleAmount}
                onChange={(e) => setSettleAmount(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="stl-ref">Settlement Ref #</label>
              <input id="stl-ref" value={settleRef} onChange={(e) => setSettleRef(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="stl-notes">Notes</label>
              <input id="stl-notes" value={settleNotes} onChange={(e) => setSettleNotes(e.target.value)} />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
            <span>Posts an atomic INSURANCE_SETTLEMENT credit in the ledger and computes patient payable split.</span>
            <button type="submit" className="btn" disabled={settleMut.isPending}>
              {settleMut.isPending ? 'Recording…' : 'Record Settlement Payment'}
            </button>
          </div>
        </form>
      )}

      {rejectTarget && isAdmin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            transitionMut.mutate({ id: rejectTarget.id, status: 'REJECTED', rejectionReason: rejectReason });
          }}
          className="card space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold m-0">Reject Claim — {rejectTarget.claimNumber}</h4>
            <button type="button" className="btn ghost text-xs" onClick={() => setRejectTarget(null)}>Cancel</button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="field flex-1 min-w-[240px]">
              <label htmlFor="rej-reason">Rejection Reason *</label>
              <input id="rej-reason" required value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
            </div>
            <button type="submit" className="btn" disabled={transitionMut.isPending}>
              Confirm Rejection
            </button>
          </div>
        </form>
      )}

      <section className="panel space-y-4">
        <div className="panel-head flex-wrap">
          <h2 className="flex items-center gap-2">
            <FileCheck2 size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
            Insurance &amp; Ayushman Claims ({claims.length})
          </h2>
          <div className="flex items-center gap-2">
            <Filter size={15} style={{ color: 'var(--muted)' }} />
            <select
              aria-label="Filter claims by status"
              className="input"
              style={{ width: 'auto' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              {CLAIM_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st === 'ALL' ? 'All statuses' : st}
                </option>
              ))}
            </select>
          </div>
        </div>

        {claimsQ.isLoading ? (
          <div className="skeleton-box h-[80px] w-full" />
        ) : claimsQ.isError ? (
          <p className="text-sm" style={{ color: 'var(--alert)' }}>
            Unable to load claims (check role or feature access).
          </p>
        ) : claims.length === 0 ? (
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            No claims found for the selected filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                  <th className="py-2.5 pr-3">Claim #</th>
                  <th className="py-2.5 pr-3">Patient</th>
                  <th className="py-2.5 pr-3">Coverage</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3 text-right">Requested</th>
                  <th className="py-2.5 pr-3 text-right">Approved</th>
                  <th className="py-2.5 pr-3 text-right">Settled</th>
                  <th className="py-2.5 pr-3 text-right">Patient Payable</th>
                  <th className="py-2.5 pr-3">Invoice Split</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((cl) => (
                  <tr key={cl.id} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="py-2.5 pr-3 font-mono text-xs whitespace-nowrap">{cl.claimNumber}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <div className="font-medium">{cl.patientName || 'Patient'}</div>
                      <div className="text-[11px] font-mono" style={{ color: 'var(--muted)' }}>{cl.patientUhid || ''}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{cl.providerName || '—'}</div>
                      <div className="text-[11px] font-mono" style={{ color: 'var(--muted)' }}>{cl.maskedPolicyNumber || '****'}</div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className={statusChipClass(cl.status)}>{cl.status}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap">INR {cl.requestedAmount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap">{cl.approvedAmount != null ? `INR ${cl.approvedAmount}` : '—'}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap">{cl.settledAmount != null ? `INR ${cl.settledAmount}` : '—'}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap">{cl.patientPayableAmount != null ? `INR ${cl.patientPayableAmount}` : '—'}</td>
                    <td className="py-2.5 pr-3 text-[11px] whitespace-nowrap">
                      {cl.invoiceSplit ? (
                        <div>
                          <div>{cl.invoiceSplit.invoiceNumber} ({cl.invoiceSplit.invoiceStatus})</div>
                          <div style={{ color: 'var(--muted)' }}>
                            Ins: {cl.invoiceSplit.insurancePortion} · Bal: {cl.invoiceSplit.balanceDue}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>Pre-invoice</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                      {canCreateOrAdvance && cl.status === 'DRAFT' && (
                        <button type="button" className="btn ghost text-xs" onClick={() => transitionMut.mutate({ id: cl.id, status: 'PREAUTH_SUBMITTED' })}>
                          Submit Pre-Auth
                        </button>
                      )}
                      {canCreateOrAdvance && (cl.status === 'PREAUTH_SUBMITTED' || cl.status === 'QUERY_RAISED') && (
                        <button
                          type="button"
                          className="btn ghost text-xs"
                          onClick={() => {
                            setApproveTarget(cl);
                            setApproveAmount(String(cl.requestedAmount));
                          }}
                        >
                          Approve
                        </button>
                      )}
                      {canCreateOrAdvance && (cl.status === 'PREAUTH_APPROVED' || cl.status === 'QUERY_RAISED') && (
                        <button type="button" className="btn ghost text-xs" onClick={() => transitionMut.mutate({ id: cl.id, status: 'CLAIM_SUBMITTED' })}>
                          Submit Claim
                        </button>
                      )}
                      {isAdmin && cl.status === 'CLAIM_SUBMITTED' && (
                        <>
                          <button
                            type="button"
                            className="btn text-xs"
                            style={{ minHeight: '28px', padding: '3px 10px' }}
                            onClick={() => {
                              setSettleTarget(cl);
                              setSettleAmount(String(cl.approvedAmount ?? cl.requestedAmount));
                              setSettleRef(cl.referenceNumber || '');
                              setSettleNotes('');
                              setSettleIdempKey(`ui-settle-${cl.id}-${Date.now()}`);
                            }}
                          >
                            Settle
                          </button>
                          <button
                            type="button"
                            className="btn ghost text-xs"
                            onClick={() => {
                              setRejectTarget(cl);
                              setRejectReason('');
                            }}
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
