import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { billingApi, emrApi, insuranceApi } from '../lib/api';
import { resolvePatientByQuery, toBranchUuid } from '../lib/ids';
import { useAuth } from '../contexts/AuthContext';
import { ClaimsTab } from '../components/billing/ClaimsTab';
import { CreditCard, Receipt, Search, Plus, FileText } from 'lucide-react';

interface LedgerRow {
  paymentId: string;
  invoiceId: string;
  patientId: string;
  entryType: string;
  amount: number;
  paymentMethod: string;
  status: string;
  referenceNumber?: string;
  recordedAt?: string;
}

interface ChargeRow {
  id: string;
  serviceCode: string;
  category: string;
  quantity: number;
  netAmount?: number;
  unitPrice?: number;
  payerType: string;
}

interface InvoiceRow {
  id: string;
  invoiceNumber?: string;
  invoiceType?: string;
  status?: string;
  grossAmount?: number;
  netAmount?: number;
  grossTotal?: number;
  paidAmount?: number;
  balanceDue?: number;
}

const DEFAULT_UUID = '00000000-0000-0000-0000-000000000001';

export default function BillingPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const lookupRef = useRef<HTMLInputElement>(null);
  const branchUuid = toBranchUuid(user?.branchId);

  const [encounterLookup, setEncounterLookup] = useState(() => searchParams.get('encounterId') || '');
  const [activeEncounterId, setActiveEncounterId] = useState(() => searchParams.get('encounterId') || '');
  const [activeInvoiceId, setActiveInvoiceId] = useState('');
  const [billingTab, setBillingTab] = useState<'ledger' | 'claims'>(() =>
    searchParams.get('tab') === 'claims' ? 'claims' : 'ledger',
  );
  const canViewClaimsTab = (user?.roles ?? []).some((r) =>
    ['HOSPITAL_ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE', 'MEDICAL_DIRECTOR'].includes(r.toUpperCase()),
  );
  const [patientQuery, setPatientQuery] = useState('');
  const [resolvedEncounters, setResolvedEncounters] = useState<{ id: string; encounterNumber?: string; encounterType?: string }[]>([]);
  const [resolvedPatientUuid, setResolvedPatientUuid] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  const [chargeForm, setChargeForm] = useState({
    encounterId: searchParams.get('encounterId') || '',
    patientId: searchParams.get('patientId') || DEFAULT_UUID,
    serviceCode: 'CONS-GEN',
    category: 'GENERAL',
    quantity: '1',
  });

  const [invForm, setInvForm] = useState({
    encounterId: searchParams.get('encounterId') || '',
    patientId: searchParams.get('patientId') || DEFAULT_UUID,
    invoiceType: 'OPD',
  });

  useEffect(() => {
    const encParam = searchParams.get('encounterId');
    const patParam = searchParams.get('patientId');
    if (encParam) {
      setEncounterLookup(encParam);
      setActiveEncounterId(encParam);
      setChargeForm((f) => ({ ...f, encounterId: encParam, ...(patParam ? { patientId: patParam } : {}) }));
      setInvForm((f) => ({ ...f, encounterId: encParam, ...(patParam ? { patientId: patParam } : {}) }));
    }
  }, [searchParams]);

  const handleFindPatientEncounters = async () => {
    if (!patientQuery.trim()) return;
    try {
      const p = await resolvePatientByQuery(patientQuery);
      setResolvedPatientUuid(p.id);
      const list = await emrApi.getPatientEncounters(p.id);
      const encs = Array.isArray(list) ? list : [];
      setResolvedEncounters(encs);
      setChargeForm((f) => ({ ...f, patientId: p.id, ...(encs[0]?.id ? { encounterId: encs[0].id } : {}) }));
      setInvForm((f) => ({ ...f, patientId: p.id, ...(encs[0]?.id ? { encounterId: encs[0].id } : {}) }));
      if (encs[0]?.id) {
        setEncounterLookup(encs[0].id);
        setActiveEncounterId(encs[0].id);
      }
      setInfo(`Loaded ${encs.length} encounter(s) for ${p.firstName} ${p.lastName} (${p.uhid}).`);
      setErr('');
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Unable to resolve patient encounters');
    }
  };

  const [payForm, setPayForm] = useState({
    invoiceId: '',
    amount: '500',
    paymentMethod: 'UPI',
    referenceNumber: '',
  });

  const { data: ledger = [], isLoading: loadingLedger } = useQuery<LedgerRow[]>({
    queryKey: ['billing-ledger'],
    queryFn: () => billingApi.getLedger(),
  });

  const { data: charges = [], isLoading: loadingCharges } = useQuery<ChargeRow[]>({
    queryKey: ['billing-charges', activeEncounterId],
    queryFn: () => billingApi.getEncounterCharges(activeEncounterId),
    enabled: activeEncounterId.trim().length > 10,
  });

  const { data: invoice } = useQuery<InvoiceRow>({
    queryKey: ['billing-invoice', activeInvoiceId],
    queryFn: () => billingApi.getInvoice(activeInvoiceId),
    enabled: activeInvoiceId.trim().length > 10,
  });

  const { data: invoiceSplit } = useQuery<{
    insurancePortion: number;
    patientPaidPortion: number;
    patientPayableAmount: number;
  }>({
    queryKey: ['billing-invoice-split', activeInvoiceId],
    queryFn: () => insuranceApi.getInvoiceSplit(activeInvoiceId),
    enabled: activeInvoiceId.trim().length > 10 && canViewClaimsTab,
    retry: false,
  });

  const onErr = (e: unknown) => {
    const ex = e as { response?: { data?: { message?: string; detail?: string; error?: string } } };
    setErr(ex?.response?.data?.message ?? ex?.response?.data?.detail ?? ex?.response?.data?.error ?? 'Billing request failed');
    setInfo('');
  };

  const postChargeMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return billingApi.postCharge({
        branchId: branchUuid,
        encounterId: chargeForm.encounterId.trim(),
        patientId: chargeForm.patientId.trim(),
        serviceCode: chargeForm.serviceCode.trim(),
        category: chargeForm.category,
        quantity: Number(chargeForm.quantity) || 1,
        postedBy: user?.uuid || DEFAULT_UUID,
      });
    },
    onSuccess: () => {
      const encId = chargeForm.encounterId.trim();
      setErr('');
      setInfo('Charge posted to encounter.');
      setActiveEncounterId(encId);
      setEncounterLookup(encId);
      setInvForm((f) => ({ ...f, encounterId: encId, patientId: chargeForm.patientId.trim() }));
      qc.invalidateQueries({ queryKey: ['billing-charges', encId] });
    },
    onError: onErr,
  });

  const genInvMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return billingApi.generateInvoice({
        branchId: branchUuid,
        encounterId: invForm.encounterId.trim(),
        patientId: invForm.patientId.trim(),
        invoiceType: invForm.invoiceType,
        createdBy: user?.uuid || DEFAULT_UUID,
      });
    },
    onSuccess: (created: InvoiceRow) => {
      setErr('');
      setActiveInvoiceId(created.id);
      setPayForm((p) => ({
        ...p,
        invoiceId: created.id,
        amount: String(created.balanceDue ?? created.netAmount ?? created.grossAmount ?? 500),
      }));
      setInfo(`Invoice ${created.invoiceNumber ?? created.id} generated.`);
    },
    onError: onErr,
  });

  const payMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return billingApi.collectPayment({
        branchId: branchUuid,
        invoiceId: payForm.invoiceId.trim(),
        idempotencyKey: `ui-${Date.now()}`,
        amount: Number(payForm.amount),
        paymentMethod: payForm.paymentMethod,
        referenceNumber: payForm.referenceNumber || undefined,
        receivedBy: user?.uuid || DEFAULT_UUID,
      });
    },
    onSuccess: () => {
      setErr('');
      setInfo('Payment collected and recorded in ledger.');
      qc.invalidateQueries({ queryKey: ['billing-ledger'] });
      qc.invalidateQueries({ queryKey: ['dashboard-revenue'] });
      qc.invalidateQueries({ queryKey: ['rep-revenue'] });
      if (activeInvoiceId) qc.invalidateQueries({ queryKey: ['billing-invoice', activeInvoiceId] });
    },
    onError: onErr,
  });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Billing, Invoices &amp; Ledger</h1>
          <p>Post encounter charges, generate invoices, collect payments and track insurance claims.</p>
        </div>
        {canViewClaimsTab && (
          <div className="inline-flex" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', background: '#fff' }} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={billingTab === 'ledger'}
              onClick={() => setBillingTab('ledger')}
              className="min-h-[36px] px-4 text-xs sm:text-sm cursor-pointer"
              style={{
                background: billingTab === 'ledger' ? 'var(--green-700)' : 'var(--mint-50)',
                color: billingTab === 'ledger' ? '#fff' : 'var(--ink)',
                fontWeight: billingTab === 'ledger' ? 600 : 500,
              }}
            >
              Billing &amp; Ledger
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={billingTab === 'claims'}
              onClick={() => setBillingTab('claims')}
              className="min-h-[36px] px-4 text-xs sm:text-sm cursor-pointer"
              style={{
                borderLeft: '1px solid var(--line)',
                background: billingTab === 'claims' ? 'var(--green-700)' : 'var(--mint-50)',
                color: billingTab === 'claims' ? '#fff' : 'var(--ink)',
                fontWeight: billingTab === 'claims' ? 600 : 500,
              }}
            >
              Claims
            </button>
          </div>
        )}
      </header>

      {billingTab === 'claims' && canViewClaimsTab && <ClaimsTab />}

      {billingTab === 'ledger' && (
        <>

      {err && (
        <div
          role="alert"
          className="mb-4 px-4 py-3 text-sm"
          style={{ border: '1px solid var(--alert)', background: 'var(--alert-bg)', color: 'var(--alert)' }}
        >
          {err}
        </div>
      )}
      {info && (
        <div
          role="status"
          className="mb-4 px-4 py-3 text-sm"
          style={{ border: '1px solid var(--ink)', background: 'var(--green-tint)', color: 'var(--ink)' }}
        >
          {info}
        </div>
      )}

      <div className="dash-grid">
        {/* Encounter Charges + Invoice summary */}
        <div className="span-8 flex flex-col gap-4">
          <section className="panel space-y-4">
            <div className="panel-head flex-wrap mb-0">
              <h2 className="flex items-center gap-2">
                <Receipt size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
                Encounter charges
              </h2>

              <form
                className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-[390px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveEncounterId(encounterLookup.trim());
                  setErr('');
                }}
              >
                <div className="search-group flex-1 min-w-0" style={{ maxWidth: 'none' }}>
                  <div className="relative flex-1">
                    <Search
                      size={18}
                      strokeWidth={1.5}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--muted)' }}
                    />
                    <input
                      ref={lookupRef}
                      aria-label="Encounter UUID lookup"
                      className="search-input"
                      placeholder="Encounter UUID..."
                      value={encounterLookup}
                      onChange={(e) => setEncounterLookup(e.target.value)}
                    />
                  </div>
                  <button className="search-btn" type="submit">
                    Load
                  </button>
                </div>
                {activeEncounterId && (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setEncounterLookup('');
                      setActiveEncounterId('');
                      setErr('');
                    }}
                  >
                    Clear
                  </button>
                )}
              </form>
            </div>

            {!activeEncounterId ? (
              <div
                className="p-8 text-center space-y-3"
                style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
              >
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  Enter an Encounter UUID above to inspect billed line items.
                </p>
                <button type="button" className="btn ghost" onClick={() => lookupRef.current?.focus()}>
                  <Search size={18} strokeWidth={1.5} />
                  Enter encounter UUID
                </button>
              </div>
            ) : loadingCharges ? (
              <div className="space-y-2" aria-label="Loading encounter charges">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="skeleton-box h-[56px] w-full" />
                ))}
              </div>
            ) : charges.length === 0 ? (
              <div
                className="p-8 text-center space-y-3"
                style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
              >
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  No charges recorded for encounter {activeEncounterId}.
                </p>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setEncounterLookup('');
                    setActiveEncounterId('');
                  }}
                >
                  Clear lookup
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[14px] border-collapse">
                  <thead>
                    <tr className="text-left text-[12px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                      <th className="py-3 pr-4 font-medium">Service</th>
                      <th className="py-3 pr-4 font-medium">Category</th>
                      <th className="py-3 pr-4 text-right font-medium">Qty</th>
                      <th className="py-3 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {charges.map((c) => (
                      <tr
                        key={c.id}
                        className="transition-colors hover:bg-[var(--bg)]"
                        style={{ height: '56px', borderTop: '1px solid var(--line)' }}
                      >
                        <td className="py-2 pr-4 font-mono text-[13px] font-medium whitespace-nowrap" style={{ color: 'var(--ink)' }}>
                          {c.serviceCode}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {c.category}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums whitespace-nowrap">{c.quantity}</td>
                        <td className="py-2 text-right font-medium tabular-nums whitespace-nowrap" style={{ color: 'var(--ink)' }}>
                          {c.netAmount ?? c.unitPrice ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {invoice && (
            <section className="panel space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-mono break-all" style={{ color: 'var(--muted)' }}>
                    Invoice ID: {invoice.id}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-medium" style={{ color: 'var(--ink)' }}>
                    <span>{invoice.invoiceNumber ?? 'Invoice'}</span>
                    <span className="chip duty">{invoice.status}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="tile">
                  <span>Gross</span>
                  <b>{invoice.grossAmount ?? invoice.netAmount ?? invoice.grossTotal ?? 0}</b>
                </div>
                <div className="tile">
                  <span>Paid</span>
                  <b style={{ color: 'var(--green-deep)' }}>{invoice.paidAmount ?? 0}</b>
                </div>
                <div className="tile">
                  <span>Balance</span>
                  <b style={{ color: (invoice.balanceDue ?? 0) > 0 ? 'var(--alert)' : 'var(--ink)' }}>
                    {invoice.balanceDue ?? 0}
                  </b>
                </div>
              </div>

              {invoiceSplit && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="tile">
                    <span>Insurance Portion</span>
                    <b style={{ color: 'var(--green-deep)' }}>{invoiceSplit.insurancePortion}</b>
                  </div>
                  <div className="tile">
                    <span>Paid by Patient</span>
                    <b>{invoiceSplit.patientPaidPortion}</b>
                  </div>
                  <div className="tile">
                    <span>Patient Payable</span>
                    <b>{invoiceSplit.patientPayableAmount}</b>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Action forms column */}
        <div className="span-4 flex flex-col gap-4">
          <div className="panel space-y-2.5">
            <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Resolve Patient UHID / Name → Encounter
            </div>
            <div className="flex gap-2">
              <input
                aria-label="Find patient for billing"
                className="input flex-1"
                placeholder="Patient UHID or Name..."
                value={patientQuery}
                onChange={(e) => setPatientQuery(e.target.value)}
              />
              <button type="button" className="btn ghost shrink-0" onClick={() => void handleFindPatientEncounters()}>
                <Search size={14} strokeWidth={1.75} />
              </button>
            </div>
            {resolvedEncounters.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {resolvedEncounters.map((enc) => (
                  <button
                    key={enc.id}
                    type="button"
                    className={activeEncounterId === enc.id ? 'chip ok cursor-pointer' : 'chip duty cursor-pointer'}
                    onClick={() => {
                      setEncounterLookup(enc.id);
                      setActiveEncounterId(enc.id);
                      setChargeForm((f) => ({ ...f, encounterId: enc.id, patientId: resolvedPatientUuid || f.patientId }));
                      setInvForm((f) => ({ ...f, encounterId: enc.id, patientId: resolvedPatientUuid || f.patientId }));
                    }}
                  >
                    {enc.encounterNumber || enc.id.slice(0, 8)} · {enc.encounterType || 'VISIT'}
                  </button>
                ))}
              </div>
            )}
          </div>

          <form className="panel flex flex-col gap-3" onSubmit={(e) => postChargeMut.mutate(e)}>
            <div className="panel-head mb-1">
              <h2 className="flex items-center gap-2">
                <Plus size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
                1. Post charge
              </h2>
            </div>

            <div>
              <label htmlFor="chg-enc" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Encounter UUID *
              </label>
              <input
                id="chg-enc"
                className="input"
                placeholder="Encounter UUID *"
                value={chargeForm.encounterId}
                onChange={(e) => setChargeForm({ ...chargeForm, encounterId: e.target.value })}
                required
              />
            </div>

            <div>
              <label htmlFor="chg-patient" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Patient UUID *
              </label>
              <input
                id="chg-patient"
                className="input"
                placeholder="Patient UUID *"
                value={chargeForm.patientId}
                onChange={(e) => setChargeForm({ ...chargeForm, patientId: e.target.value })}
                required
              />
            </div>

            <div>
              <label htmlFor="chg-code" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Service code *
              </label>
              <input
                id="chg-code"
                className="input"
                placeholder="Service Code (e.g. CONS-GEN)"
                value={chargeForm.serviceCode}
                onChange={(e) => setChargeForm({ ...chargeForm, serviceCode: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="chg-cat" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                  Category
                </label>
                <select
                  id="chg-cat"
                  className="input"
                  value={chargeForm.category}
                  onChange={(e) => setChargeForm({ ...chargeForm, category: e.target.value })}
                >
                  {['GENERAL', 'CONSULTATION', 'PROCEDURE', 'LAB', 'RADIOLOGY', 'PHARMACY', 'BED'].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="chg-qty" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                  Qty *
                </label>
                <input
                  id="chg-qty"
                  className="input"
                  type="number"
                  min={1}
                  placeholder="Qty"
                  value={chargeForm.quantity}
                  onChange={(e) => setChargeForm({ ...chargeForm, quantity: e.target.value })}
                  required
                />
              </div>
            </div>

            <button type="submit" className="btn w-full mt-1" disabled={postChargeMut.isPending}>
              {postChargeMut.isPending ? 'Posting…' : 'Post charge'}
            </button>
          </form>

          <form className="panel flex flex-col gap-3" onSubmit={(e) => genInvMut.mutate(e)}>
            <div className="panel-head mb-1">
              <h2 className="flex items-center gap-2">
                <FileText size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
                2. Generate invoice
              </h2>
            </div>

            <div>
              <label htmlFor="inv-enc" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Encounter UUID *
              </label>
              <input
                id="inv-enc"
                className="input"
                placeholder="Encounter UUID *"
                value={invForm.encounterId}
                onChange={(e) => setInvForm({ ...invForm, encounterId: e.target.value })}
                required
              />
            </div>

            <div>
              <label htmlFor="inv-patient" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Patient UUID *
              </label>
              <input
                id="inv-patient"
                className="input"
                placeholder="Patient UUID *"
                value={invForm.patientId}
                onChange={(e) => setInvForm({ ...invForm, patientId: e.target.value })}
                required
              />
            </div>

            <div>
              <label htmlFor="inv-type" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Invoice type
              </label>
              <select
                id="inv-type"
                className="input"
                value={invForm.invoiceType}
                onChange={(e) => setInvForm({ ...invForm, invoiceType: e.target.value })}
              >
                {['OPD', 'IPD', 'PHARMACY', 'DIAGNOSTIC', 'EMERGENCY', 'PACKAGE'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <button type="submit" className="btn ghost w-full mt-1" disabled={genInvMut.isPending}>
              {genInvMut.isPending ? 'Generating…' : 'Generate invoice'}
            </button>
          </form>

          <form className="panel flex flex-col gap-3" onSubmit={(e) => payMut.mutate(e)}>
            <div className="panel-head mb-1">
              <h2 className="flex items-center gap-2">
                <CreditCard size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
                3. Collect payment
              </h2>
            </div>

            <div>
              <label htmlFor="pay-inv" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Invoice UUID *
              </label>
              <input
                id="pay-inv"
                className="input"
                placeholder="Invoice UUID *"
                value={payForm.invoiceId}
                onChange={(e) => setPayForm({ ...payForm, invoiceId: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="pay-amt" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                  Amount *
                </label>
                <input
                  id="pay-amt"
                  className="input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Amount *"
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  required
                />
              </div>
              <div>
                <label htmlFor="pay-method" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                  Method
                </label>
                <select
                  id="pay-method"
                  className="input"
                  value={payForm.paymentMethod}
                  onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
                >
                  {['UPI', 'CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'WALLET', 'INSURANCE_SETTLEMENT'].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="pay-ref" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Reference # (optional)
              </label>
              <input
                id="pay-ref"
                className="input"
                placeholder="Reference # (optional)"
                value={payForm.referenceNumber}
                onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })}
              />
            </div>

            <button type="submit" className="btn w-full mt-1" disabled={payMut.isPending}>
              {payMut.isPending ? 'Collecting…' : 'Collect payment'}
            </button>
          </form>
        </div>

        {/* Payment Ledger */}
        <section className="panel span-12">
          <div className="panel-head">
            <h2 className="flex items-center gap-2">
              <CreditCard size={18} strokeWidth={1.5} style={{ color: 'var(--green-deep)' }} />
              Payment ledger ({ledger.length})
            </h2>
          </div>

          {loadingLedger ? (
            <div className="space-y-2" aria-label="Loading payment ledger">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton-box h-[56px] w-full" />
              ))}
            </div>
          ) : ledger.length === 0 ? (
            <div
              className="p-8 text-center space-y-3"
              style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
            >
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                No ledger entries recorded yet.
              </p>
              <button
                type="button"
                className="btn ghost"
                onClick={() => qc.invalidateQueries({ queryKey: ['billing-ledger'] })}
              >
                Refresh ledger
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[14px] border-collapse">
                <thead>
                  <tr className="text-left text-[12px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                    <th className="py-3 pr-4 font-medium">Payment ID</th>
                    <th className="py-3 pr-4 font-medium">Type</th>
                    <th className="py-3 pr-4 font-medium">Method</th>
                    <th className="py-3 pr-4 font-medium">Status</th>
                    <th className="py-3 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((l) => (
                    <tr
                      key={l.paymentId}
                      className="transition-colors hover:bg-[var(--bg)]"
                      style={{ height: '56px', borderTop: '1px solid var(--line)' }}
                    >
                      <td className="py-2 pr-4 font-mono text-[13px] whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                        {l.paymentId}
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        <span className={l.entryType === 'CREDIT' ? 'chip ok' : 'chip off'}>{l.entryType}</span>
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap" style={{ color: 'var(--ink)' }}>
                        {l.paymentMethod}
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        <span className="chip duty">{l.status}</span>
                      </td>
                      <td className="py-2 text-right font-medium tabular-nums whitespace-nowrap" style={{ color: 'var(--ink)' }}>
                        {l.amount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
        </>
      )}
    </div>
  );
}
