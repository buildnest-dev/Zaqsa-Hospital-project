import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { reportApi } from '../lib/api';
import { BedDouble, Download, Pill, Calendar, IndianRupee, AlertTriangle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

type ReportTab = 'occupancy' | 'revenue' | 'opd' | 'stock';

interface BedRow {
  ward: string;
  ward_type: string;
  total_beds: number;
  occupied: number;
  available: number;
  occupancy_pct: number;
}

interface RevenueRow {
  invoice_date: string;
  branch: string;
  invoice_count: number;
  gross_total: number;
  collected: number;
  outstanding: number;
  payer_type: string;
}

interface OpdRow {
  visit_date: string;
  department: string;
  total_appointments: number;
  completed: number;
  no_show: number;
  cancelled: number;
}

interface StockAlertRow {
  location: string;
  item_name: string;
  batch_number: string;
  expiry_date: string;
  quantity: number;
  reorder_level?: number;
  alert_type: string;
}

function localDateOffset(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ReportErrorBox({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
      style={{
        background: 'var(--warn-bg)',
        border: '1px solid rgba(122, 82, 18, 0.25)',
        borderRadius: 'var(--radius)',
        color: 'var(--warn-fg)',
      }}
    >
      <div className="flex items-center gap-2">
        <AlertTriangle size={16} strokeWidth={1.75} className="shrink-0" />
        <span>Reports are temporarily unavailable. Please try again in a moment.</span>
      </div>
      <button type="button" className="btn ghost text-xs" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

export default function ReportsPage() {
  const thirtyDaysAhead = localDateOffset(30);
  const thirtyDaysAgo = localDateOffset(-30);

  const [tab, setTab] = useState<ReportTab>('occupancy');
  const [fromDate, setFromDate] = useState(thirtyDaysAgo);
  const [toDate, setToDate] = useState(thirtyDaysAhead);
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null);
  const [exportErr, setExportErr] = useState('');

  const { data: beds = [], isLoading: loadingBeds, isError: bedsError, refetch: refetchBeds } = useQuery<BedRow[]>({
    queryKey: ['rep-occupancy'],
    queryFn: () => reportApi.bedOccupancy(),
  });

  const { data: revenue = [], isLoading: loadingRev, isError: revError, refetch: refetchRev } = useQuery<RevenueRow[]>({
    queryKey: ['rep-revenue', fromDate, toDate],
    queryFn: () => reportApi.revenueSummary({ from_date: fromDate, to_date: toDate }),
    enabled: tab === 'revenue',
  });

  const { data: opd = [], isLoading: loadingOpd, isError: opdError, refetch: refetchOpd } = useQuery<OpdRow[]>({
    queryKey: ['rep-opd', fromDate, toDate],
    queryFn: () => reportApi.opdStatistics({ from_date: fromDate, to_date: toDate }),
    enabled: tab === 'opd',
  });

  const { data: alerts = [], isLoading: loadingAlerts, isError: alertsError, refetch: refetchAlerts } = useQuery<StockAlertRow[]>({
    queryKey: ['rep-stock'],
    queryFn: () => reportApi.pharmacyStockAlert(),
    enabled: tab === 'stock',
  });

  const handleExport = async (fmt: 'pdf' | 'excel') => {
    setExportErr('');
    setExporting(fmt);
    try {
      await reportApi.exportRevenue(fmt, { from_date: fromDate, to_date: toDate });
    } catch {
      setExportErr(`Failed to export ${fmt.toUpperCase()} report.`);
    } finally {
      setExporting(null);
    }
  };

  const resetDateRange = () => {
    setFromDate(thirtyDaysAgo);
    setToDate(thirtyDaysAhead);
  };

  const tabs: { id: ReportTab; label: string; icon: LucideIcon }[] = [
    { id: 'occupancy', label: 'Bed Occupancy',        icon: BedDouble },
    { id: 'revenue',   label: 'Revenue Summary',      icon: IndianRupee },
    { id: 'opd',       label: 'OPD Statistics',       icon: Calendar },
    { id: 'stock',     label: 'Pharmacy Stock Alert', icon: Pill },
  ];

  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="crumb">Home / Reports</div>
          <div className="eyebrow">Analytics &amp; Exports</div>
          <h1>Reports &amp; Analytics</h1>
          <p>Operational, clinical and financial reports with PDF &amp; Excel export.</p>
        </div>
      </section>

      <div className="page space-y-6">
        {exportErr && (
          <div
            role="alert"
            className="px-4 py-3 text-sm"
            style={{
              borderRadius: 'var(--radius)',
              border: '1px solid var(--alert)',
              background: 'var(--alert-bg)',
              color: 'var(--alert)',
            }}
          >
            {exportErr}
          </div>
        )}

        {/* Segmented Tabs + Date Range / Export Controls */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div
            className="inline-flex max-w-full overflow-x-auto"
            style={{
              border: '1px solid var(--line)',
              borderRadius: 'var(--radius)',
              background: '#ffffff',
            }}
            role="tablist"
            aria-label="Report categories"
          >
            {tabs.map((t, idx) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className="min-h-[36px] px-4 inline-flex items-center gap-2 text-[14px] cursor-pointer whitespace-nowrap"
                  style={{
                    borderLeft: idx > 0 ? '1px solid var(--line)' : undefined,
                    background: active ? 'var(--green-700)' : 'var(--mint-50)',
                    color: active ? '#ffffff' : 'var(--ink)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <t.icon size={15} strokeWidth={1.75} />
                  {t.label}
                </button>
              );
            })}
          </div>

          {(tab === 'revenue' || tab === 'opd') && (
            <div className="flex flex-wrap items-end gap-3 w-full lg:w-auto">
              <div className="field w-full sm:w-40">
                <label htmlFor="rep-from-date">From date</label>
                <input
                  id="rep-from-date"
                  aria-label="From date"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                />
              </div>
              <div className="field w-full sm:w-40">
                <label htmlFor="rep-to-date">To date</label>
                <input
                  id="rep-to-date"
                  aria-label="To date"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </div>
              {tab === 'revenue' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => handleExport('pdf')}
                    disabled={exporting !== null}
                  >
                    <Download size={15} strokeWidth={1.75} />
                    {exporting === 'pdf' ? 'Exporting…' : 'PDF'}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => handleExport('excel')}
                    disabled={exporting !== null}
                  >
                    <Download size={15} strokeWidth={1.75} />
                    {exporting === 'excel' ? 'Exporting…' : 'Excel'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bed Occupancy */}
        {tab === 'occupancy' && (
          <section className="card space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 pb-3"
              style={{ borderBottom: '1px solid var(--line)' }}
            >
              <h2 className="text-[17px] font-medium m-0">Ward bed occupancy ({beds.length})</h2>
              <span className="tag">Inpatient</span>
            </div>

            {loadingBeds ? (
              <div className="space-y-2" aria-label="Loading bed occupancy">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton-mint h-[48px] w-full" />
                ))}
              </div>
            ) : bedsError ? (
              <ReportErrorBox onRetry={() => void refetchBeds()} />
            ) : beds.length === 0 ? (
              <div className="empty-mint space-y-3">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No ward bed occupancy data found.
                </p>
                <button type="button" className="btn ghost" onClick={() => refetchBeds()}>
                  Refresh occupancy
                </button>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Ward</th>
                      <th>Type</th>
                      <th className="text-right">Total</th>
                      <th className="text-right">Occupied</th>
                      <th className="text-right">Available</th>
                      <th className="text-right">Occupancy</th>
                    </tr>
                  </thead>
                  <tbody>
                    {beds.map((b, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap">{b.ward}</td>
                        <td className="whitespace-nowrap">
                          <span className="chip duty">{b.ward_type}</span>
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap">{b.total_beds}</td>
                        <td className="text-right tabular-nums whitespace-nowrap">{b.occupied}</td>
                        <td
                          className="text-right font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--green-700)' }}
                        >
                          {b.available}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <span
                            className={
                              b.occupancy_pct > 90
                                ? 'chip bad'
                                : b.occupancy_pct > 70
                                ? 'chip warn'
                                : 'chip ok'
                            }
                          >
                            {b.occupancy_pct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Revenue Summary */}
        {tab === 'revenue' && (
          <section className="card space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 pb-3"
              style={{ borderBottom: '1px solid var(--line)' }}
            >
              <h2 className="text-[17px] font-medium m-0">Revenue summary ({revenue.length} row(s))</h2>
              <span className="tag">Billing</span>
            </div>

            {loadingRev ? (
              <div className="space-y-2" aria-label="Loading revenue summary">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton-mint h-[48px] w-full" />
                ))}
              </div>
            ) : revError ? (
              <ReportErrorBox onRetry={() => void refetchRev()} />
            ) : revenue.length === 0 ? (
              <div className="empty-mint space-y-3">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No invoices recorded in the selected date range.
                </p>
                <button type="button" className="btn ghost" onClick={resetDateRange}>
                  Reset date range
                </button>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Branch</th>
                      <th>Payer</th>
                      <th className="text-right">Invoices</th>
                      <th className="text-right">Gross</th>
                      <th className="text-right">Collected</th>
                      <th className="text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {revenue.map((r, i) => (
                      <tr key={i}>
                        <td className="font-mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {r.invoice_date}
                        </td>
                        <td className="whitespace-nowrap">{r.branch}</td>
                        <td className="whitespace-nowrap">
                          <span className="chip duty">{r.payer_type}</span>
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap">{r.invoice_count}</td>
                        <td className="text-right tabular-nums whitespace-nowrap">{r.gross_total}</td>
                        <td
                          className="text-right font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--green-700)' }}
                        >
                          {r.collected}
                        </td>
                        <td
                          className="text-right font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: r.outstanding > 0 ? 'var(--alert)' : 'var(--muted)' }}
                        >
                          {r.outstanding}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* OPD Statistics */}
        {tab === 'opd' && (
          <section className="card space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 pb-3"
              style={{ borderBottom: '1px solid var(--line)' }}
            >
              <h2 className="text-[17px] font-medium m-0">OPD statistics ({opd.length} row(s))</h2>
              <span className="tag">Outpatient</span>
            </div>

            {loadingOpd ? (
              <div className="space-y-2" aria-label="Loading OPD statistics">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton-mint h-[48px] w-full" />
                ))}
              </div>
            ) : opdError ? (
              <ReportErrorBox onRetry={() => void refetchOpd()} />
            ) : opd.length === 0 ? (
              <div className="empty-mint space-y-3">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No OPD appointment records found in this date range.
                </p>
                <button type="button" className="btn ghost" onClick={resetDateRange}>
                  Reset date range
                </button>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Department</th>
                      <th className="text-right">Total</th>
                      <th className="text-right">Completed</th>
                      <th className="text-right">No-show</th>
                      <th className="text-right">Cancelled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {opd.map((o, i) => (
                      <tr key={i}>
                        <td className="font-mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {o.visit_date}
                        </td>
                        <td className="whitespace-nowrap">{o.department}</td>
                        <td className="text-right tabular-nums whitespace-nowrap">{o.total_appointments}</td>
                        <td
                          className="text-right font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--green-700)' }}
                        >
                          {o.completed}
                        </td>
                        <td
                          className="text-right tabular-nums whitespace-nowrap"
                          style={{ color: o.no_show > 0 ? 'var(--ink)' : 'var(--muted)' }}
                        >
                          {o.no_show}
                        </td>
                        <td
                          className="text-right tabular-nums whitespace-nowrap"
                          style={{ color: o.cancelled > 0 ? 'var(--alert)' : 'var(--muted)' }}
                        >
                          {o.cancelled}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Pharmacy Stock Alert */}
        {tab === 'stock' && (
          <section className="card space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 pb-3"
              style={{ borderBottom: '1px solid var(--line)' }}
            >
              <h2 className="text-[17px] font-medium m-0">Pharmacy reorder &amp; expiry alerts ({alerts.length})</h2>
              <span className="tag">Inventory</span>
            </div>

            {loadingAlerts ? (
              <div className="space-y-2" aria-label="Loading stock alerts">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton-mint h-[48px] w-full" />
                ))}
              </div>
            ) : alertsError ? (
              <ReportErrorBox onRetry={() => void refetchAlerts()} />
            ) : alerts.length === 0 ? (
              <div className="empty-mint space-y-3">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No low-stock or near-expiry alerts at this time.
                </p>
                <button type="button" className="btn ghost" onClick={() => refetchAlerts()}>
                  Refresh alerts
                </button>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Location</th>
                      <th>Item</th>
                      <th>Batch</th>
                      <th>Expiry</th>
                      <th className="text-right">Qty / Reorder</th>
                      <th className="text-right">Alert</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alerts.map((a, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {a.location}
                        </td>
                        <td className="font-medium whitespace-nowrap">{a.item_name}</td>
                        <td className="font-mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {a.batch_number}
                        </td>
                        <td className="font-mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                          {a.expiry_date}
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap">
                          {a.quantity} / {a.reorder_level ?? 10}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <span className={a.alert_type === 'EXPIRY_SOON' ? 'chip bad' : 'chip warn'}>
                            {a.alert_type}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
