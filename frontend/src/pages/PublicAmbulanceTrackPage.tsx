import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ambulance,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  PhoneCall,
  RefreshCw,
  Search,
  Siren,
  UserCheck,
} from 'lucide-react';
import PublicShell from '../components/PublicShell';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { publicApi } from '../lib/api';
import { useHospitalSlug, usePublicHospital, usePublicHref } from '../public/usePublicData';

interface AmbulanceTrackResponse {
  bookingReference: string;
  status: string;
  statusLabel: string;
  requestedCategory: string;
  categoryTitle: string;
  callerName: string;
  maskedCallerPhone: string;
  pickupAddress: string;
  destination: string;
  emergencyNotes?: string | null;
  driverAccepted: boolean;
  driverName?: string | null;
  contactPhone?: string | null;
  vehicleNumber?: string | null;
  vehicleDisplayName?: string | null;
  pickupLat?: number | null;
  pickupLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  currentLat?: number | null;
  currentLng?: number | null;
  distanceKm?: number | null;
  etaMinutes?: number | null;
  locationAgeSeconds?: number | null;
  requestedAt?: string | null;
  acceptedAt?: string | null;
  locationUpdatedAt?: string | null;
  completedAt?: string | null;
  hospitalName: string;
  hospitalSlug: string;
  hospitalEmergencyPhone?: string | null;
  isDemo?: boolean;
}

const STEPS = [
  { key: 'REQUESTED', label: 'Request Placed' },
  { key: 'DISPATCHED', label: 'Driver Accepted' },
  { key: 'AT_PICKUP', label: 'At Pickup' },
  { key: 'EN_ROUTE', label: 'En Route Hospital' },
  { key: 'COMPLETED', label: 'Completed' },
];

function LiveAmbulanceMap({
  data,
  dataUpdatedAt,
}: {
  data: AmbulanceTrackResponse;
  dataUpdatedAt: number;
}) {
  const [tickNow, setTickNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hasLiveGps =
    data.driverAccepted &&
    data.currentLat != null &&
    data.currentLng != null &&
    data.locationUpdatedAt != null;

  const liveAgeSeconds = useMemo(() => {
    if (!hasLiveGps || data.locationAgeSeconds == null) return null;
    const elapsedSinceFetch = dataUpdatedAt > 0 ? Math.max(0, Math.floor((tickNow - dataUpdatedAt) / 1000)) : 0;
    return Math.max(0, data.locationAgeSeconds + elapsedSinceFetch);
  }, [hasLiveGps, data.locationAgeSeconds, dataUpdatedAt, tickNow]);

  const isStale = liveAgeSeconds != null && liveAgeSeconds > 60 && data.status !== 'COMPLETED';

  const projected = useMemo(() => {
    if (!hasLiveGps) return null;
    const pts: { key: 'amb' | 'pickup' | 'dest'; lat: number; lng: number }[] = [
      { key: 'amb', lat: Number(data.currentLat), lng: Number(data.currentLng) },
    ];
    if (data.pickupLat != null && data.pickupLng != null) {
      pts.push({ key: 'pickup', lat: Number(data.pickupLat), lng: Number(data.pickupLng) });
    }
    if (data.destinationLat != null && data.destinationLng != null) {
      pts.push({ key: 'dest', lat: Number(data.destinationLat), lng: Number(data.destinationLng) });
    }
    const minLat = Math.min(...pts.map((p) => p.lat));
    const maxLat = Math.max(...pts.map((p) => p.lat));
    const minLng = Math.min(...pts.map((p) => p.lng));
    const maxLng = Math.max(...pts.map((p) => p.lng));
    const latSpan = Math.max(maxLat - minLat, 0.008);
    const lngSpan = Math.max(maxLng - minLng, 0.008);

    const project = (lat: number, lng: number) => ({
      x: pts.length === 1 ? 250 : 60 + ((lng - minLng) / lngSpan) * 380,
      y: pts.length === 1 ? 112 : 185 - ((lat - minLat) / latSpan) * 140,
    });

    const amb = project(Number(data.currentLat), Number(data.currentLng));
    const pickup = data.pickupLat != null && data.pickupLng != null ? project(Number(data.pickupLat), Number(data.pickupLng)) : null;
    const dest = data.destinationLat != null && data.destinationLng != null ? project(Number(data.destinationLat), Number(data.destinationLng)) : null;
    return { amb, pickup, dest };
  }, [hasLiveGps, data.currentLat, data.currentLng, data.pickupLat, data.pickupLng, data.destinationLat, data.destinationLng]);

  if (!data.driverAccepted) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 space-y-1.5">
        <div className="font-semibold flex items-center gap-1.5">
          <Clock size={14} />
          Waiting for ambulance driver acceptance
        </div>
        <p className="m-0">
          Real-time GPS coordinates and the ambulance contact number will appear automatically as soon as an available driver accepts your request.
        </p>
      </div>
    );
  }

  if (!hasLiveGps) {
    return (
      <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950 space-y-1.5">
        <div className="font-semibold flex items-center gap-1.5">
          <MapPin size={14} />
          Waiting for live GPS signal from driver&apos;s device
        </div>
        <p className="m-0">
          Driver has accepted your request. No GPS coordinates have arrived yet — you can call the ambulance contact number above directly.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {isStale && (
        <div role="alert" className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={16} className="text-amber-700 shrink-0" />
            <span>
              GPS location was last updated {liveAgeSeconds} seconds ago (over 60 seconds). The driver&apos;s signal may be paused — please call the ambulance directly if urgent.
            </span>
          </div>
          {(data.contactPhone || data.hospitalEmergencyPhone) && (
            <a
              href={`tel:${data.contactPhone || data.hospitalEmergencyPhone}`}
              className="btn bg-red-600 text-white border-0 text-xs"
            >
              <PhoneCall size={13} />
              <span>Call Now</span>
            </a>
          )}
        </div>
      )}

      <div className="rounded-xl border overflow-hidden bg-slate-950 text-white" style={{ borderColor: '#1e293b' }}>
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-900 border-b border-slate-800 text-xs">
          <div className={`flex items-center gap-2 font-semibold ${isStale ? 'text-amber-400' : 'text-emerald-400'}`}>
            <span className={`w-2 h-2 rounded-full ${isStale ? 'bg-amber-400' : 'bg-emerald-400 animate-ping'}`} />
            <span>{isStale ? 'GPS SIGNAL STALE' : 'LIVE REAL GPS'}</span>
            {liveAgeSeconds != null && (
              <span className="text-slate-300 font-normal">
                · Last updated {liveAgeSeconds} {liveAgeSeconds === 1 ? 'second' : 'seconds'} ago
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-slate-300 font-mono text-[11px]">
            <span>
              {Number(data.currentLat).toFixed(5)}, {Number(data.currentLng).toFixed(5)}
            </span>
            <a
              href={`https://www.google.com/maps?q=${data.currentLat},${data.currentLng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sky-300 hover:underline font-sans font-medium"
            >
              <span>Open Map</span>
              <ExternalLink size={11} />
            </a>
          </div>
        </div>

        {projected && (
          <svg viewBox="0 0 500 225" className="w-full h-56 block" role="img" aria-label="Live ambulance real GPS map">
            <defs>
              <pattern id="ambGrid" width="25" height="25" patternUnits="userSpaceOnUse">
                <path d="M 25 0 L 0 0 0 25" fill="none" stroke="#1e293b" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="500" height="225" fill="url(#ambGrid)" />

            {projected.pickup && projected.dest && (
              <line
                x1={projected.pickup.x}
                y1={projected.pickup.y}
                x2={projected.dest.x}
                y2={projected.dest.y}
                stroke="#334155"
                strokeWidth="3"
                strokeDasharray="6 6"
              />
            )}

            {projected.pickup && (
              <g transform={`translate(${projected.pickup.x}, ${projected.pickup.y})`}>
                <circle r="7" fill="#f59e0b" stroke="#fff" strokeWidth="2" />
                <text x="11" y="4" fill="#fde68a" fontSize="11" fontWeight="600">Pickup</text>
              </g>
            )}

            {projected.dest && (
              <g transform={`translate(${projected.dest.x}, ${projected.dest.y})`}>
                <rect x="-7" y="-7" width="14" height="14" rx="3" fill="#10b981" stroke="#fff" strokeWidth="2" />
                <text x="11" y="4" fill="#a7f3d0" fontSize="11" fontWeight="600">Hospital</text>
              </g>
            )}

            <g transform={`translate(${projected.amb.x}, ${projected.amb.y})`}>
              <circle r="18" fill={isStale ? '#f59e0b' : '#ef4444'} opacity="0.25" />
              <circle r="9" fill={isStale ? '#f59e0b' : '#ef4444'} stroke="#ffffff" strokeWidth="2.5" />
              <text x="13" y="-6" fill="#ffffff" fontSize="11" fontWeight="700">
                {data.vehicleNumber || 'AMBULANCE'}
              </text>
            </g>
          </svg>
        )}

        {(data.distanceKm != null || data.etaMinutes != null) && (
          <div className="px-4 py-2.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span>
              {data.distanceKm != null ? `Est. distance: ${data.distanceKm} km` : ''}
            </span>
            <span>
              {data.etaMinutes != null ? `Est. ETA: ~${data.etaMinutes} min (estimate)` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PublicAmbulanceTrackPage() {
  const { slug: paramSlug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const routeSlug = useHospitalSlug();
  const pubHref = usePublicHref();
  const { data: hospitalData } = usePublicHospital();
  const effectiveSlug = routeSlug || paramSlug || hospitalData?.hospital?.slug || '';

  const storeKey = `zaqsa_amb_track_v1:${effectiveSlug || 'default'}`;
  const initialStored = useMemo(() => {
    try {
      const raw = window.sessionStorage.getItem(storeKey);
      return raw ? (JSON.parse(raw) as { ref?: string; phone?: string }) : {};
    } catch {
      return {};
    }
  }, [storeKey]);

  const [refInput, setRefInput] = useState(searchParams.get('ref') || initialStored.ref || '');
  const [phoneInput, setPhoneInput] = useState(searchParams.get('phone') || initialStored.phone || '');
  const [activeCreds, setActiveCreds] = useState<{ ref: string; phone: string } | null>(() => {
    const r = (searchParams.get('ref') || initialStored.ref || '').trim();
    const p = (searchParams.get('phone') || initialStored.phone || '').trim();
    return r && p ? { ref: r, phone: p } : null;
  });
  const [formErr, setFormErr] = useState('');

  const trackQ = useQuery<AmbulanceTrackResponse>({
    queryKey: ['public-ambulance-track', effectiveSlug || 'default', activeCreds?.ref, activeCreds?.phone],
    queryFn: () =>
      publicApi.trackAmbulance(effectiveSlug || undefined, {
        ref: activeCreds!.ref,
        phone: activeCreds!.phone,
      }),
    enabled: Boolean(activeCreds?.ref && activeCreds?.phone),
    refetchInterval: 4000,
    retry: false,
  });

  const handleTrackSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRef = refInput.trim().toUpperCase();
    const cleanPhone = phoneInput.trim();
    if (!cleanRef || cleanPhone.replace(/\D/g, '').length < 10) {
      setFormErr('Enter your Booking Reference (e.g. AMB-XXXXXX) and your 10-digit contact phone.');
      return;
    }
    setFormErr('');
    try {
      window.sessionStorage.setItem(storeKey, JSON.stringify({ ref: cleanRef, phone: cleanPhone }));
    } catch {
      // ignore
    }
    setActiveCreds({ ref: cleanRef, phone: cleanPhone });
  };

  const track = trackQ.data;
  const isDemo = Boolean(track?.isDemo ?? hospitalData?.hospital?.isDemo);
  const activeStepIdx = track ? STEPS.findIndex((s) => s.key === track.status) : -1;

  const apiErr = trackQ.error
    ? ((trackQ.error as { response?: { data?: { detail?: string; error?: string } } })?.response?.data?.detail ||
       'Ambulance booking not found for that reference and phone number.')
    : '';

  return (
    <PublicShell>
      <div className="pub-container py-8 max-w-3xl space-y-6">
        <ServerWakeupBanner />

        {isDemo && (
          <div
            role="alert"
            className="rounded-xl border-2 border-amber-500 bg-amber-50 px-5 py-4 text-amber-950 shadow-sm flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <AlertTriangle size={24} className="text-amber-700 shrink-0" />
              <div className="text-base sm:text-lg font-bold tracking-tight">
                DEMO ONLY. No ambulance will be sent. In a real emergency call 112.
              </div>
            </div>
            <a
              href="tel:112"
              className="btn bg-amber-700 hover:bg-amber-800 text-white border-0 font-bold text-sm shrink-0"
            >
              <PhoneCall size={15} />
              <span>Call 112</span>
            </a>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium mb-1" style={{ color: 'var(--pub-maroon)' }}>
              <Link to={pubHref('/')} className="hover:underline">Home</Link> /{' '}
              <Link to={pubHref('/ambulance')} className="hover:underline">Emergency Ambulance</Link> / Track Live
            </div>
            <h1 className="text-2xl font-semibold m-0 flex items-center gap-2">
              <Ambulance size={22} className="text-red-600" />
              <span>Live Ambulance Tracker</span>
            </h1>
          </div>
          <Link to={pubHref('/ambulance')} className="btn bg-red-600 hover:bg-red-700 text-white border-0 text-xs">
            <Siren size={14} />
            <span>Book Another Ambulance</span>
          </Link>
        </div>

        <form onSubmit={handleTrackSubmit} className="card space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="field">
              <label htmlFor="amb-track-ref">Booking Reference *</label>
              <input
                id="amb-track-ref"
                type="text"
                placeholder="e.g. AMB-7K4P9Q"
                value={refInput}
                onChange={(e) => setRefInput(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="amb-track-phone">Booked Phone Number *</label>
              <input
                id="amb-track-phone"
                type="tel"
                placeholder="10-digit mobile number"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
              />
            </div>
          </div>
          {(formErr || apiErr) && (
            <div role="alert" className="px-3 py-2 rounded-lg text-xs bg-red-50 border border-red-200 text-red-800">
              {formErr || apiErr}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn text-xs">
              <Search size={14} />
              <span>Track Live Location</span>
            </button>
            {activeCreds && (
              <button
                type="button"
                className="btn ghost text-xs"
                onClick={() => trackQ.refetch()}
              >
                <RefreshCw size={13} className={trackQ.isFetching ? 'animate-spin' : ''} />
                <span>Refresh Now</span>
              </button>
            )}
          </div>
        </form>

        {track && (
          <div className="space-y-4">
            {/* Status Header & Timeline */}
            <div className="card space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm px-2.5 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                      {track.bookingReference}
                    </span>
                    <span className="chip info text-xs">{track.requestedCategory.replace('_', '-')} Ambulance</span>
                    <span className={track.status === 'CANCELLED' ? 'chip alert text-xs' : 'chip ok text-xs'}>
                      {track.statusLabel}
                    </span>
                  </div>
                  <div className="text-xs mt-2 space-y-0.5" style={{ color: 'var(--muted)' }}>
                    <div><strong>Pickup:</strong> {track.pickupAddress}</div>
                    <div><strong>Destination:</strong> {track.destination}</div>
                    {track.emergencyNotes && <div><strong>Notes:</strong> {track.emergencyNotes}</div>}
                  </div>
                </div>
                {track.hospitalEmergencyPhone && (
                  <a href={`tel:${track.hospitalEmergencyPhone}`} className="btn ghost text-xs shrink-0">
                    <PhoneCall size={14} />
                    <span>Hospital Helpline: {track.hospitalEmergencyPhone}</span>
                  </a>
                )}
              </div>

              {track.status !== 'CANCELLED' && (
                <div className="grid grid-cols-5 gap-1.5 pt-2">
                  {STEPS.map((st, idx) => {
                    const reached = activeStepIdx >= idx;
                    return (
                      <div key={st.key} className="text-center">
                        <div
                          className="h-1.5 rounded-full mb-1.5"
                          style={{ background: reached ? '#dc2626' : '#e5e7eb' }}
                        />
                        <span
                          className="text-[11px] block leading-tight font-medium"
                          style={{ color: reached ? '#991b1b' : 'var(--muted)' }}
                        >
                          {st.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Driver & Contact Card once accepted */}
            {track.driverAccepted && (
              <div className="card border-emerald-300 bg-emerald-50/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
                      <UserCheck size={20} />
                    </span>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                        Ambulance Accepted &amp; Dispatched
                      </div>
                      <div className="font-semibold text-base text-slate-900">
                        {track.driverName || 'Assigned Driver'}
                        {track.vehicleNumber ? ` · ${track.vehicleNumber}` : ''}
                      </div>
                      {track.vehicleDisplayName && (
                        <div className="text-xs text-slate-600">{track.vehicleDisplayName}</div>
                      )}
                    </div>
                  </div>

                  {track.contactPhone && (
                    <a
                      href={`tel:${track.contactPhone}`}
                      className="btn bg-emerald-600 hover:bg-emerald-700 text-white border-0 font-semibold inline-flex items-center gap-2"
                    >
                      <PhoneCall size={16} />
                      <span>Ambulance Contact: {track.contactPhone}</span>
                    </a>
                  )}
                </div>

                {track.contactPhone && (
                  <div className="text-xs text-emerald-900 flex flex-wrap items-center gap-3 pt-1 border-t border-emerald-200">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <CheckCircle2 size={13} /> Direct Driver / Ambulance Number visible
                    </span>
                    {track.etaMinutes != null && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={13} /> Est. ETA ~{track.etaMinutes} min
                        {track.distanceKm != null ? ` (~${track.distanceKm} km, estimate)` : ' (estimate)'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Live GPS Map (Real GPS Only) */}
            <LiveAmbulanceMap data={track} dataUpdatedAt={trackQ.dataUpdatedAt} />
          </div>
        )}
      </div>
    </PublicShell>
  );
}
