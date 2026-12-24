import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ambulance,
  CheckCircle2,
  Crosshair,
  HeartPulse,
  MapPin,
  Navigation,
  PhoneCall,
  ShieldAlert,
  Siren,
  Snowflake,
  Wind,
} from 'lucide-react';
import PublicShell from '../components/PublicShell';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { publicApi } from '../lib/api';
import { useHospitalSlug, usePublicHospital, usePublicHref } from '../public/usePublicData';
import clsx from 'clsx';

export interface AmbulanceOption {
  category: string;
  title: string;
  description: string;
  features: string[];
  baseFare?: number | null;
  perKmRate?: number | null;
  totalVehicles: number;
  availableVehicles: number;
  availableNow: boolean;
}

interface OptionsResponse {
  hospitalSlug: string;
  hospitalName: string;
  hospitalAddress: string;
  emergencyPhone?: string | null;
  isDemo?: boolean;
  options: AmbulanceOption[];
}

function categoryIcon(cat: string) {
  switch (cat) {
    case 'ICU':
      return HeartPulse;
    case 'AC':
      return Snowflake;
    case 'NEONATAL':
      return ShieldAlert;
    default:
      return Wind;
  }
}

export default function PublicAmbulancePage() {
  const { slug: paramSlug = '' } = useParams<{ slug: string }>();
  const routeSlug = useHospitalSlug();
  const pubHref = usePublicHref();
  const navigate = useNavigate();
  const { data: hospitalData, isError: hospitalError, error: hospitalErr } = usePublicHospital();

  const effectiveSlug = routeSlug || paramSlug || hospitalData?.hospital?.slug || '';
  const isHospitalNotFound =
    Boolean(routeSlug || paramSlug) &&
    hospitalError &&
    (hospitalErr as { response?: { status?: number } })?.response?.status === 404;

  const optionsQ = useQuery<OptionsResponse>({
    queryKey: ['public-ambulance-options', effectiveSlug || 'default'],
    queryFn: () => publicApi.getAmbulanceOptions(effectiveSlug || undefined),
    enabled: !isHospitalNotFound,
  });

  const options = useMemo(() => optionsQ.data?.options ?? [], [optionsQ.data?.options]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ICU');
  const [callerName, setCallerName] = useState('');
  const [callerPhone, setCallerPhone] = useState('');
  const [patientUhid, setPatientUhid] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [destination, setDestination] = useState<string | null>(null);
  const [emergencyNotes, setEmergencyNotes] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState('');
  const [err, setErr] = useState('');
  const [slowBookingWarning, setSlowBookingWarning] = useState(false);

  const effectiveCategory = useMemo(() => {
    if (options.length === 0) return selectedCategory;
    return options.some((o) => o.category === selectedCategory) ? selectedCategory : options[0].category;
  }, [options, selectedCategory]);

  const defaultDestination = useMemo(() => {
    if (!optionsQ.data?.hospitalName) return '';
    return optionsQ.data.hospitalAddress
      ? `${optionsQ.data.hospitalName} — ${optionsQ.data.hospitalAddress}`
      : optionsQ.data.hospitalName;
  }, [optionsQ.data]);

  const effectiveDestination = destination ?? defaultDestination;

  const hospitalName = optionsQ.data?.hospitalName || hospitalData?.hospital?.name || 'Hospital Emergency Dispatch';
  const isDemo = Boolean(optionsQ.data?.isDemo ?? hospitalData?.hospital?.isDemo);
  const emergencyPhone =
    optionsQ.data?.emergencyPhone ||
    hospitalData?.hospital?.emergencyPhone ||
    hospitalData?.hospital?.contactPhone ||
    '';

  const bookMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      publicApi.bookAmbulance(effectiveSlug || undefined, payload),
    onSuccess: (res: { bookingReference: string }) => {
      setSlowBookingWarning(false);
      const cleanPhone = callerPhone.trim();
      const storeKey = `zaqsa_amb_track_v1:${effectiveSlug || 'default'}`;
      try {
        window.sessionStorage.setItem(storeKey, JSON.stringify({ ref: res.bookingReference, phone: cleanPhone }));
      } catch {
        // ignore storage restrictions
      }
      navigate(pubHref(`/ambulance/track?ref=${encodeURIComponent(res.bookingReference)}`));
    },
    onError: (e: unknown) => {
      setSlowBookingWarning(false);
      const ex = e as { response?: { status?: number; data?: { detail?: string; error?: string; message?: string } } };
      const callPart = emergencyPhone ? ` Please call ${emergencyPhone} immediately.` : ' Please call the hospital emergency desk directly.';
      if (!ex?.response || (ex.response.status && ex.response.status >= 502)) {
        setErr(`Ambulance booking service did not respond in time.${callPart}`);
      } else {
        const msg = ex.response.data?.detail || ex.response.data?.message || ex.response.data?.error || 'Could not place ambulance booking.';
        setErr(msg.toLowerCase().includes('please call') ? msg : `${msg}${callPart}`);
      }
    },
  });

  useEffect(() => {
    if (!bookMut.isPending) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSlowBookingWarning(true);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [bookMut.isPending]);

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('GPS is not supported on this device. Please enter the pickup address manually.');
      return;
    }
    setGpsStatus('Detecting your current GPS location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setPickupCoords({ lat, lng });
        setGpsStatus(`Real GPS captured (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        if (!pickupAddress.trim()) {
          setPickupAddress(`GPS Location (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
        }
      },
      () => {
        setGpsStatus('Location permission denied or unavailable. Enter pickup address manually.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setSlowBookingWarning(false);
    const digits = callerPhone.replace(/\D/g, '');
    if (callerName.trim().length < 2) {
      setErr('Please enter patient or caller name.');
      return;
    }
    if (digits.length < 10) {
      setErr('Please enter a valid 10-digit contact phone number.');
      return;
    }
    if (pickupAddress.trim().length < 4) {
      setErr('Please enter the pickup address or capture your GPS location.');
      return;
    }
    bookMut.mutate({
      category: effectiveCategory,
      callerName: callerName.trim(),
      callerPhone: callerPhone.trim(),
      patientUhid: patientUhid.trim() || undefined,
      pickupAddress: pickupAddress.trim(),
      destination: effectiveDestination.trim() || undefined,
      emergencyNotes: emergencyNotes.trim() || undefined,
      ...(pickupCoords ? { pickupLat: pickupCoords.lat, pickupLng: pickupCoords.lng } : {}),
    });
  };

  return (
    <PublicShell>
      {/* Large Prominent Emergency Call Bar at Very Top */}
      <div className="bg-red-700 text-white border-b border-red-800">
        <div className="pub-container py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <Siren size={20} className="shrink-0" />
            <span>Medical Emergency? Speak directly with {hospitalName} dispatch:</span>
          </div>
          {emergencyPhone ? (
            <a
              href={`tel:${emergencyPhone}`}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white text-red-700 font-bold text-base shadow-md hover:bg-rose-50 transition-colors no-underline"
            >
              <PhoneCall size={18} />
              <span>Call Emergency Now · {emergencyPhone}</span>
            </a>
          ) : (
            <span className="text-xs font-medium text-rose-100">
              24/7 Emergency Dispatch Online
            </span>
          )}
        </div>
      </div>

      <section className="hero" style={{ background: 'linear-gradient(135deg, #fff1f2 0%, #fde8ef 100%)', borderBottom: '1px solid #fecdd3' }}>
        <div className="hero-inner">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <div className="crumb">
                <Link to={pubHref('/')}>Home</Link> / Emergency Ambulance
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide bg-red-600 text-white">
                <Siren size={12} />
                24/7 Emergency Response
              </div>
              <h1 className="m-0">Book Emergency Ambulance</h1>
              <p className="m-0 text-sm" style={{ color: 'var(--muted)' }}>
                Choose ICU, AC, or Non-AC ambulance from {hospitalName}. Track live driver GPS and view ambulance contact details once accepted.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link to={pubHref('/ambulance/track')} className="btn ghost inline-flex items-center gap-1.5">
                <Navigation size={15} />
                <span>Track Live Ambulance</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div className="pub-container py-8 max-w-5xl space-y-6">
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

        {isHospitalNotFound ? (
          <div className="card text-center space-y-3">
            <span className="tag">404</span>
            <h2 className="text-lg font-semibold m-0">Hospital not found</h2>
            <Link to="/" className="btn inline-flex">Public Hospital Portal</Link>
          </div>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Step 1: Ambulance Type Cards */}
            <div className="lg:col-span-7 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold m-0 flex items-center gap-2">
                  <Ambulance size={18} className="text-red-600" />
                  <span>1. Choose Ambulance Option</span>
                </h2>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  Instant driver dispatch
                </span>
              </div>

              {optionsQ.isLoading ? (
                <div className="card text-sm" style={{ color: 'var(--muted)' }}>
                  Loading available ambulance options…
                </div>
              ) : (
                <div className="space-y-3">
                  {options.map((opt) => {
                    const Icon = categoryIcon(opt.category);
                    const selected = effectiveCategory === opt.category;
                    const hasFare = opt.baseFare != null || opt.perKmRate != null;
                    return (
                      <button
                        key={opt.category}
                        type="button"
                        onClick={() => setSelectedCategory(opt.category)}
                        className={clsx(
                          'w-full text-left card transition-all cursor-pointer p-4 border-2',
                          selected ? 'border-red-600 bg-rose-50/40 shadow-sm' : 'border-transparent hover:border-rose-200',
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <span
                              className={clsx(
                                'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                                selected ? 'bg-red-600 text-white' : 'bg-rose-100 text-rose-700',
                              )}
                            >
                              <Icon size={20} />
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[15px]">{opt.title}</span>
                                <span className="chip ok text-[11px]">
                                  {opt.availableVehicles > 0
                                    ? `${opt.availableVehicles} Available Now`
                                    : 'On-Call Dispatch'}
                                </span>
                              </div>
                              <p className="text-xs mt-1 mb-2" style={{ color: 'var(--muted)' }}>
                                {opt.description}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {opt.features.map((f) => (
                                  <span
                                    key={f}
                                    className="px-2 py-0.5 rounded-full text-[11px] bg-white border"
                                    style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}
                                  >
                                    {f}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            {hasFare && (
                              <>
                                {opt.baseFare != null && (
                                  <div className="text-sm font-bold text-red-700">
                                    Est. INR {Number(opt.baseFare).toLocaleString('en-IN')}
                                  </div>
                                )}
                                {opt.perKmRate != null && (
                                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                    Est. +INR {Number(opt.perKmRate)}/km
                                  </div>
                                )}
                                <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                                  Estimate only
                                </div>
                              </>
                            )}
                            {selected && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 mt-1.5">
                                <CheckCircle2 size={13} /> Selected
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: Pickup Details & Book */}
            <form onSubmit={handleSubmit} className="lg:col-span-5 card space-y-4">
              <div>
                <h2 className="text-base font-semibold m-0">2. Pickup &amp; Emergency Details</h2>
                <p className="text-xs mt-1 mb-0" style={{ color: 'var(--muted)' }}>
                  Selected: <strong>{effectiveCategory.replace('_', '-')}</strong> Ambulance
                </p>
              </div>

              {slowBookingWarning && (
                <div role="alert" className="px-3.5 py-3 rounded-lg text-xs bg-amber-50 border border-amber-300 text-amber-950 space-y-2">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle size={14} />
                    <span>Booking is taking over 10 seconds — please call directly for immediate dispatch.</span>
                  </div>
                  {emergencyPhone && (
                    <a
                      href={`tel:${emergencyPhone}`}
                      className="btn bg-red-600 text-white border-0 text-xs inline-flex items-center gap-1.5"
                    >
                      <PhoneCall size={13} />
                      <span>Call Emergency Now · {emergencyPhone}</span>
                    </a>
                  )}
                </div>
              )}

              {err && (
                <div role="alert" className="px-3.5 py-3 rounded-lg text-xs bg-red-50 border border-red-300 text-red-900 space-y-2">
                  <div>{err}</div>
                  {emergencyPhone && (
                    <a
                      href={`tel:${emergencyPhone}`}
                      className="btn bg-red-600 text-white border-0 text-xs inline-flex items-center gap-1.5"
                    >
                      <PhoneCall size={13} />
                      <span>Call {emergencyPhone} Now</span>
                    </a>
                  )}
                </div>
              )}

              <div className="field">
                <label htmlFor="amb-caller-name">Patient or Caller Name *</label>
                <input
                  id="amb-caller-name"
                  type="text"
                  placeholder="Enter full name"
                  value={callerName}
                  onChange={(e) => setCallerName(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="amb-caller-phone">Contact Phone Number *</label>
                <input
                  id="amb-caller-phone"
                  type="tel"
                  placeholder="10-digit mobile number"
                  value={callerPhone}
                  onChange={(e) => setCallerPhone(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="amb-pickup" className="!mb-0">Pickup Address / Landmark *</label>
                  <button
                    type="button"
                    onClick={handleUseCurrentGps}
                    className="text-[11px] font-semibold inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-red-700 border border-rose-200 cursor-pointer"
                  >
                    <Crosshair size={12} />
                    Use Current GPS
                  </button>
                </div>
                <textarea
                  id="amb-pickup"
                  rows={2}
                  placeholder="House / street / landmark for ambulance pickup"
                  value={pickupAddress}
                  onChange={(e) => setPickupAddress(e.target.value)}
                  required
                />
                {gpsStatus && (
                  <div className="text-[11px] mt-1 flex items-center gap-1" style={{ color: 'var(--muted)' }}>
                    <MapPin size={11} />
                    <span>{gpsStatus}</span>
                  </div>
                )}
              </div>

              <div className="field">
                <label htmlFor="amb-dest">Destination Hospital</label>
                <input
                  id="amb-dest"
                  type="text"
                  value={effectiveDestination}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="field">
                  <label htmlFor="amb-uhid">Patient UHID (optional)</label>
                  <input
                    id="amb-uhid"
                    type="text"
                    placeholder="e.g. SLK2026000001"
                    value={patientUhid}
                    onChange={(e) => setPatientUhid(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="amb-notes">Emergency Note</label>
                  <input
                    id="amb-notes"
                    type="text"
                    placeholder="e.g. Chest pain, oxygen needed"
                    value={emergencyNotes}
                    onChange={(e) => setEmergencyNotes(e.target.value)}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={bookMut.isPending}
                className="btn w-full bg-red-600 hover:bg-red-700 text-white border-0 py-3 font-semibold text-sm flex items-center justify-center gap-2"
              >
                <Siren size={16} />
                <span>{bookMut.isPending ? 'Dispatching Request…' : 'Book Emergency Ambulance'}</span>
              </button>

              <div className="text-[11px] text-center" style={{ color: 'var(--muted)' }}>
                Driver contact &amp; real-time GPS appear once a driver accepts your request.
              </div>
            </form>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
