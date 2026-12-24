import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { insuranceApi } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { AlertTriangle, CheckCircle2, Edit3, Eye, EyeOff, Plus, ShieldCheck } from 'lucide-react';

export interface CoverageItem {
  id: number;
  tenantId: number;
  patientId: string;
  coverageType: 'AYUSHMAN_BHARAT' | 'PRIVATE_INSURANCE' | 'OTHER_GOVT_SCHEME' | string;
  providerName: string;
  maskedNumber: string;
  policyHolderName: string;
  relationshipToPatient: string;
  validFrom?: string | null;
  validTo?: string | null;
  sumInsured?: number | null;
  verificationStatus: 'UNVERIFIED' | 'VERIFIED_MANUALLY' | 'REJECTED' | 'EXPIRED' | string;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  verificationNote?: string | null;
  submittedBy: 'STAFF' | 'PATIENT' | string;
  statusLabel?: string;
  manualNotice?: string;
}

export interface ClaimItem {
  id: string;
  claimNumber: string;
  coverageId?: number | null;
  coverageType?: string | null;
  providerName?: string | null;
  maskedPolicyNumber?: string | null;
  patientId: string;
  patientName?: string | null;
  patientUhid?: string | null;
  admissionId?: string | null;
  encounterId?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  status: string;
  requestedAmount: number;
  approvedAmount?: number | null;
  settledAmount?: number | null;
  patientPayableAmount?: number | null;
  rejectionReason?: string | null;
  referenceNumber?: string | null;
  notes?: string | null;
}

export function looksLikeAadhaar(raw: string): boolean {
  const noSep = raw.trim().replace(/[\s-]/g, '');
  return /^\d{12}$/.test(noSep);
}

export function verificationBadgeClass(status: string): string {
  switch (status) {
    case 'VERIFIED_MANUALLY':
      return 'chip ok';
    case 'REJECTED':
    case 'EXPIRED':
      return 'chip bad';
    default:
      return 'chip warn';
  }
}

export function verificationBadgeText(cov: CoverageItem): string {
  if (cov.verificationStatus === 'VERIFIED_MANUALLY') return 'Verified manually';
  if (cov.verificationStatus === 'REJECTED') return 'Rejected';
  if (cov.verificationStatus === 'EXPIRED') return 'Expired';
  return cov.submittedBy === 'PATIENT' ? 'Submitted by patient, not verified' : 'Not verified';
}

interface Props {
  patientId: string;
  patientName: string;
}

export function PatientCoverageTab({ patientId, patientName }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const roles = (user?.roles ?? []).map((r) => r.toUpperCase());
  const canManage = roles.includes('HOSPITAL_ADMIN') || roles.includes('RECEPTIONIST');
  const isAdmin = roles.includes('HOSPITAL_ADMIN');

  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingCov, setEditingCov] = useState<CoverageItem | null>(null);
  const [verifyingCov, setVerifyingCov] = useState<CoverageItem | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<'VERIFIED_MANUALLY' | 'REJECTED'>('VERIFIED_MANUALLY');
  const [verifyNote, setVerifyNote] = useState('');
  const [revealedMap, setRevealedMap] = useState<Record<number, string>>({});

  const [form, setForm] = useState({
    coverageType: 'AYUSHMAN_BHARAT',
    providerName: 'Ayushman Bharat PM-JAY',
    cardOrPolicyNumber: '',
    policyHolderName: patientName,
    relationshipToPatient: 'SELF',
    validFrom: '',
    validTo: '',
    sumInsured: '',
  });

  const [claimForm, setClaimForm] = useState({
    coverageId: '',
    requestedAmount: '',
    invoiceId: '',
    referenceNumber: '',
    notes: '',
    submitPreauth: true,
  });

  const coveragesQ = useQuery<CoverageItem[]>({
    queryKey: ['patient-coverages', patientId],
    queryFn: () => insuranceApi.listPatientCoverages(patientId),
  });

  const claimsQ = useQuery<ClaimItem[]>({
    queryKey: ['patient-insurance-claims', patientId],
    queryFn: () => insuranceApi.listPatientClaims(patientId),
  });

  const saveCovMut = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault();
      if (form.cardOrPolicyNumber.trim() && looksLikeAadhaar(form.cardOrPolicyNumber)) {
        throw new Error('Aadhaar numbers (12 digits) must not be stored. Enter your Ayushman PM-JAY ID or policy number.');
      }
      const payload = {
        coverageType: form.coverageType,
        providerName: form.providerName.trim(),
        cardOrPolicyNumber: form.cardOrPolicyNumber.trim(),
        policyHolderName: form.policyHolderName.trim(),
        relationshipToPatient: form.relationshipToPatient,
        validFrom: form.validFrom || null,
        validTo: form.validTo || null,
        sumInsured: form.sumInsured ? Number(form.sumInsured) : null,
      };
      return editingCov
        ? insuranceApi.updateCoverage(editingCov.id, payload)
        : insuranceApi.createCoverage(patientId, payload);
    },
    onSuccess: () => {
      setErr('');
      setInfo(editingCov ? 'Coverage updated (status reset to unverified).' : 'Coverage added.');
      setShowForm(false);
      setEditingCov(null);
      setForm({
        coverageType: 'AYUSHMAN_BHARAT',
        providerName: 'Ayushman Bharat PM-JAY',
        cardOrPolicyNumber: '',
        policyHolderName: patientName,
        relationshipToPatient: 'SELF',
        validFrom: '',
        validTo: '',
        sumInsured: '',
      });
      qc.invalidateQueries({ queryKey: ['patient-coverages', patientId] });
    },
    onError: (e: unknown) => {
      const ex = e as { message?: string; response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || ex?.message || 'Unable to save coverage');
      setInfo('');
    },
  });

  const verifyMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!verifyingCov) return Promise.reject(new Error('No coverage selected'));
      return insuranceApi.verifyCoverage(verifyingCov.id, {
        status: verifyStatus,
        verificationNote: verifyNote.trim(),
      });
    },
    onSuccess: () => {
      setErr('');
      setInfo('Coverage verification status updated.');
      setVerifyingCov(null);
      setVerifyNote('');
      qc.invalidateQueries({ queryKey: ['patient-coverages', patientId] });
    },
    onError: (e: unknown) => {
      const ex = e as { message?: string; response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || ex?.message || 'Verification failed');
    },
  });

  const revealMut = useMutation({
    mutationFn: (covId: number) => insuranceApi.revealCoverage(covId),
    onSuccess: (res: { id: number; fullNumber: string }) => {
      setRevealedMap((m) => ({ ...m, [res.id]: res.fullNumber }));
      setInfo('Full card/policy number revealed and logged to audit trail.');
      setErr('');
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || 'Unable to reveal number');
    },
  });

  const createClaimMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return insuranceApi.createClaim({
        patientId,
        coverageId: Number(claimForm.coverageId),
        requestedAmount: Number(claimForm.requestedAmount),
        invoiceId: claimForm.invoiceId.trim() || null,
        referenceNumber: claimForm.referenceNumber.trim() || null,
        notes: claimForm.notes.trim() || null,
        submitPreauth: claimForm.submitPreauth,
      });
    },
    onSuccess: (created: ClaimItem) => {
      setErr('');
      setInfo(`Claim ${created.claimNumber} created (${created.status}).`);
      setClaimForm({ coverageId: '', requestedAmount: '', invoiceId: '', referenceNumber: '', notes: '', submitPreauth: true });
      qc.invalidateQueries({ queryKey: ['patient-insurance-claims', patientId] });
      qc.invalidateQueries({ queryKey: ['insurance-claims'] });
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || 'Unable to create claim');
    },
  });

  const transitionMut = useMutation({
    mutationFn: ({ id, status, approvedAmount }: { id: string; status: string; approvedAmount?: number }) =>
      insuranceApi.transitionClaim(id, { status, ...(approvedAmount !== undefined ? { approvedAmount } : {}) }),
    onSuccess: (updated: ClaimItem) => {
      setErr('');
      setInfo(`Claim ${updated.claimNumber} moved to ${updated.status}.`);
      qc.invalidateQueries({ queryKey: ['patient-insurance-claims', patientId] });
      qc.invalidateQueries({ queryKey: ['insurance-claims'] });
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; error?: string } } };
      setErr(ex?.response?.data?.detail || ex?.response?.data?.error || 'Transition failed');
    },
  });

  const coverages = coveragesQ.data ?? [];
  const claims = claimsQ.data ?? [];

  const startEdit = (c: CoverageItem) => {
    setEditingCov(c);
    setShowForm(true);
    setForm({
      coverageType: c.coverageType,
      providerName: c.providerName,
      cardOrPolicyNumber: '',
      policyHolderName: c.policyHolderName,
      relationshipToPatient: c.relationshipToPatient,
      validFrom: c.validFrom || '',
      validTo: c.validTo || '',
      sumInsured: c.sumInsured != null ? String(c.sumInsured) : '',
    });
  };

  return (
    <div className="space-y-4">
      <div
        className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        style={{
          borderRadius: 'var(--radius)',
          background: 'var(--warn-bg)',
          border: '1px solid rgba(122, 82, 18, 0.25)',
          color: 'var(--warn-fg)',
        }}
      >
        <span className="flex items-center gap-2 font-medium">
          <AlertTriangle size={15} strokeWidth={1.75} />
          Not verified with NHA or the insurer system. Hospital manual verification only. Do not store Aadhaar numbers.
        </span>
        {canManage && (
          <button
            type="button"
            className="btn"
            style={{ minHeight: '30px', padding: '4px 12px', fontSize: '12px' }}
            onClick={() => {
              setEditingCov(null);
              setShowForm((v) => !v);
            }}
          >
            <Plus size={14} />
            {showForm && !editingCov ? 'Close form' : 'Add coverage'}
          </button>
        )}
      </div>

      {err && (
        <div role="alert" className="px-4 py-2.5 text-sm" style={{ borderRadius: 'var(--radius)', background: 'var(--alert-bg)', border: '1px solid var(--alert)', color: 'var(--alert)' }}>
          {err}
        </div>
      )}
      {info && (
        <div role="status" className="px-4 py-2.5 text-sm" style={{ borderRadius: 'var(--radius)', background: 'var(--mint-100)', border: '1px solid var(--green-700)', color: 'var(--ink)' }}>
          {info}
        </div>
      )}

      {canManage && showForm && (
        <form onSubmit={(e) => saveCovMut.mutate(e)} className="card space-y-3">
          <h4 className="text-sm font-semibold m-0">
            {editingCov ? `Edit coverage #${editingCov.id}` : 'Add Ayushman / Insurance Coverage'}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="field">
              <label htmlFor="cov-type">Coverage Type *</label>
              <select
                id="cov-type"
                value={form.coverageType}
                onChange={(e) => setForm({ ...form, coverageType: e.target.value })}
              >
                <option value="AYUSHMAN_BHARAT">Ayushman Bharat (PM-JAY)</option>
                <option value="PRIVATE_INSURANCE">Private Health Insurance</option>
                <option value="OTHER_GOVT_SCHEME">Other Govt Scheme</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="cov-prov">Insurer / TPA / Scheme *</label>
              <input
                id="cov-prov"
                required
                placeholder="PM-JAY / Star Health / CGHS"
                value={form.providerName}
                onChange={(e) => setForm({ ...form, providerName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="cov-num">
                Card / Policy Number {editingCov ? '(leave blank to keep existing)' : '*'}
              </label>
              <input
                id="cov-num"
                required={!editingCov}
                placeholder="PMJAY-DEMO-1234 (no Aadhaar)"
                value={form.cardOrPolicyNumber}
                onChange={(e) => setForm({ ...form, cardOrPolicyNumber: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="cov-holder">Policy Holder Name *</label>
              <input
                id="cov-holder"
                required
                value={form.policyHolderName}
                onChange={(e) => setForm({ ...form, policyHolderName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="cov-rel">Relationship</label>
              <select
                id="cov-rel"
                value={form.relationshipToPatient}
                onChange={(e) => setForm({ ...form, relationshipToPatient: e.target.value })}
              >
                <option value="SELF">Self</option>
                <option value="SPOUSE">Spouse</option>
                <option value="CHILD">Child</option>
                <option value="PARENT">Parent</option>
                <option value="DEPENDENT">Dependent</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="cov-from">Valid From</label>
              <input id="cov-from" type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="cov-to">Valid To</label>
              <input id="cov-to" type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="cov-sum">Sum Insured (INR)</label>
              <input
                id="cov-sum"
                type="number"
                min="0"
                step="0.01"
                placeholder="500000"
                value={form.sumInsured}
                onChange={(e) => setForm({ ...form, sumInsured: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn ghost" onClick={() => { setShowForm(false); setEditingCov(null); }}>
              Cancel
            </button>
            <button type="submit" className="btn" disabled={saveCovMut.isPending}>
              {saveCovMut.isPending ? 'Saving…' : editingCov ? 'Save changes' : 'Save coverage'}
            </button>
          </div>
        </form>
      )}

      {canManage && verifyingCov && (
        <form onSubmit={(e) => verifyMut.mutate(e)} className="card space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold m-0 flex items-center gap-2">
              <ShieldCheck size={16} style={{ color: 'var(--green-700)' }} />
              Manual Verification — {verifyingCov.providerName} ({verifyingCov.maskedNumber})
            </h4>
            <button type="button" className="btn ghost text-xs" onClick={() => setVerifyingCov(null)}>Close</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="field">
              <label htmlFor="verify-st">Verification Decision</label>
              <select id="verify-st" value={verifyStatus} onChange={(e) => setVerifyStatus(e.target.value as 'VERIFIED_MANUALLY' | 'REJECTED')}>
                <option value="VERIFIED_MANUALLY">Verified manually</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
            <div className="field sm:col-span-2">
              <label htmlFor="verify-note">Verification Note *</label>
              <input
                id="verify-note"
                required
                placeholder="e.g. Checked on official PM-JAY portal / Confirmed by phone with insurer"
                value={verifyNote}
                onChange={(e) => setVerifyNote(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="btn" disabled={verifyMut.isPending}>
              {verifyMut.isPending ? 'Saving…' : 'Confirm manual verification'}
            </button>
          </div>
        </form>
      )}

      {/* Coverages list */}
      <section className="card space-y-3">
        <h3 className="text-[16px] font-medium m-0">Recorded Coverages ({coverages.length})</h3>
        {coveragesQ.isLoading ? (
          <div className="skeleton-box h-[60px] w-full" />
        ) : coverages.length === 0 ? (
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            No Ayushman Bharat or insurance coverage recorded for this patient.
          </p>
        ) : (
          <div className="space-y-2.5">
            {coverages.map((c) => {
              const revealed = revealedMap[c.id];
              return (
                <div key={c.id} className="p-3 rounded-lg flex flex-wrap items-center justify-between gap-3" style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">{c.providerName}</span>
                      <span className="tag">{c.coverageType.replace(/_/g, ' ')}</span>
                      <span className={verificationBadgeClass(c.verificationStatus)}>
                        {verificationBadgeText(c)}
                      </span>
                    </div>
                    <div className="text-xs flex flex-wrap gap-x-4 gap-y-1" style={{ color: 'var(--muted)' }}>
                      <span>
                        Card/Policy:{' '}
                        <strong className="font-mono" style={{ color: 'var(--ink)' }}>
                          {revealed || c.maskedNumber}
                        </strong>
                      </span>
                      <span>Holder: {c.policyHolderName} ({c.relationshipToPatient})</span>
                      {c.sumInsured != null && <span>Sum Insured: INR {c.sumInsured}</span>}
                      {c.validTo && <span>Valid To: {c.validTo}</span>}
                    </div>
                    {c.verificationNote && (
                      <div className="text-[11px]" style={{ color: 'var(--green-700)' }}>
                        Note: {c.verificationNote}
                      </div>
                    )}
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn ghost text-xs"
                        onClick={() => {
                          if (revealed) {
                            setRevealedMap((m) => {
                              const copy = { ...m };
                              delete copy[c.id];
                              return copy;
                            });
                          } else {
                            revealMut.mutate(c.id);
                          }
                        }}
                      >
                        {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                        {revealed ? 'Hide' : 'Reveal number'}
                      </button>
                      <button type="button" className="btn ghost text-xs" onClick={() => startEdit(c)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      {c.verificationStatus !== 'EXPIRED' && (
                        <button
                          type="button"
                          className="btn ghost text-xs"
                          onClick={() => {
                            setVerifyingCov(c);
                            setVerifyStatus('VERIFIED_MANUALLY');
                            setVerifyNote(c.verificationNote || '');
                          }}
                        >
                          <CheckCircle2 size={13} /> Verify
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Patient Claims Section */}
      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[16px] font-medium m-0">Pre-Authorizations &amp; Claims ({claims.length})</h3>
          {!isAdmin && canManage && (
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              Reception can submit pre-auth/claims up to CLAIM_SUBMITTED; Hospital Admin settles or rejects on Billing → Claims.
            </span>
          )}
        </div>

        {canManage && coverages.some((c) => c.verificationStatus !== 'EXPIRED' && c.verificationStatus !== 'REJECTED') && (
          <form onSubmit={(e) => createClaimMut.mutate(e)} className="panel-mint grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
            <div className="field">
              <label htmlFor="pc-cov">Coverage *</label>
              <select id="pc-cov" required value={claimForm.coverageId} onChange={(e) => setClaimForm({ ...claimForm, coverageId: e.target.value })}>
                <option value="">Select coverage…</option>
                {coverages
                  .filter((c) => c.verificationStatus !== 'EXPIRED' && c.verificationStatus !== 'REJECTED')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.providerName} ({c.maskedNumber})
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pc-amt">Requested Amount (INR) *</label>
              <input
                id="pc-amt"
                type="number"
                min="1"
                step="0.01"
                required
                value={claimForm.requestedAmount}
                onChange={(e) => setClaimForm({ ...claimForm, requestedAmount: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="pc-inv">Invoice UUID (optional)</label>
              <input
                id="pc-inv"
                placeholder="Optional invoice ID"
                value={claimForm.invoiceId}
                onChange={(e) => setClaimForm({ ...claimForm, invoiceId: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="pc-ref">Ref # (optional)</label>
              <input
                id="pc-ref"
                placeholder="Pre-auth / TPA ref"
                value={claimForm.referenceNumber}
                onChange={(e) => setClaimForm({ ...claimForm, referenceNumber: e.target.value })}
              />
            </div>
            <button type="submit" className="btn" disabled={createClaimMut.isPending}>
              {createClaimMut.isPending ? 'Submitting…' : 'Create Pre-Auth'}
            </button>
          </form>
        )}

        {claims.length === 0 ? (
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>No claims recorded for this patient.</p>
        ) : (
          <div className="t-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Claim #</th>
                  <th>Coverage</th>
                  <th>Status</th>
                  <th className="text-right">Requested</th>
                  <th className="text-right">Approved</th>
                  <th className="text-right">Settled</th>
                  <th className="text-right">Patient Payable</th>
                  {canManage && <th className="text-right">Next Step</th>}
                </tr>
              </thead>
              <tbody>
                {claims.map((cl) => (
                  <tr key={cl.id}>
                    <td className="font-mono text-xs">{cl.claimNumber}</td>
                    <td className="text-xs">{cl.providerName || '—'} ({cl.maskedPolicyNumber || '****'})</td>
                    <td><span className="tag">{cl.status}</span></td>
                    <td className="text-right tabular-nums">INR {cl.requestedAmount}</td>
                    <td className="text-right tabular-nums">{cl.approvedAmount != null ? `INR ${cl.approvedAmount}` : '—'}</td>
                    <td className="text-right tabular-nums">{cl.settledAmount != null ? `INR ${cl.settledAmount}` : '—'}</td>
                    <td className="text-right tabular-nums">{cl.patientPayableAmount != null ? `INR ${cl.patientPayableAmount}` : '—'}</td>
                    {canManage && (
                      <td className="text-right space-x-1 whitespace-nowrap">
                        {cl.status === 'DRAFT' && (
                          <button type="button" className="btn ghost text-xs" onClick={() => transitionMut.mutate({ id: cl.id, status: 'PREAUTH_SUBMITTED' })}>
                            Submit Pre-Auth
                          </button>
                        )}
                        {cl.status === 'PREAUTH_SUBMITTED' && (
                          <button type="button" className="btn ghost text-xs" onClick={() => transitionMut.mutate({ id: cl.id, status: 'PREAUTH_APPROVED', approvedAmount: cl.requestedAmount })}>
                            Approve Pre-Auth
                          </button>
                        )}
                        {cl.status === 'PREAUTH_APPROVED' && (
                          <button type="button" className="btn ghost text-xs" onClick={() => transitionMut.mutate({ id: cl.id, status: 'CLAIM_SUBMITTED' })}>
                            Submit Claim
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
      </section>
    </div>
  );
}
