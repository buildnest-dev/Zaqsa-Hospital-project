import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ambulance,
  CheckCircle2,
  Crosshair,
  MapPin,
  PhoneCall,
  Plus,
  RefreshCw,
  ShieldAlert,
  Siren,
  Truck,
} from 'lucide-react';
import { ambulanceApi } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { hasAnyRole } from '../lib/roles';

interface AmbulanceVehicle {
  id: number;
  tenantId: number;
  branchId: number;
  registrationNumber: string;
  vehicleType: string;
  category: string;
  displayName?: string | null;
  featuresSummary?: string | null;
  contactPhone?: string | null;
  baseFare?: number | null;
  perKmRate?: number | null;
  status: string;
  currentLat?: number | null;
  currentLng?: number | null;
  active: boolean;
}

interface StaffTrip {
  id: number;
  bookingReference: string;
  requestedCategory: string;
  status: string;
  statusLabel: string;
  callerName: string;
  callerPhone: string;
  patientUhid?: string | null;
  pickupAddress: string;
  destination: string;
  emergencyNotes?: string | null;
  ambulanceId?: number | null;
  vehicleNumber?: string | null;
  vehicleDisplayName?: string | null;
  driverId?: number | null;
  driverName?: string | null;
  driverPhone?: string | null;
  pickupLat?: number | null;
  pickupLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  currentLat?: number | null;
  currentLng?: number | null;
  distanceKm?: number | null;
  etaMinutes?: number | null;
  locationAgeSeconds?: number | null;
  requestedAt: string;
  acceptedAt?: string | null;
  locationUpdatedAt?: string | null;
}

export default function AmbulanceDriverPage() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const canOperate = hasAnyRole(user?.roles, ['AMBULANCE_DRIVER', 'HOSPITAL_ADMIN', 'EMERGENCY']);
  const canManageFleet = hasAnyRole(user?.roles, ['HOSPITAL_ADMIN', 'EMERGENCY']);
  const isElevatedRole = hasAnyRole(user?.roles, ['HOSPITAL_ADMIN', 'SUPER_ADMIN', 'EMERGENCY']);

  const [tab, setTab] = useState<'dispatch' | 'fleet'>('dispatch');
  const [selectedVehicleByTrip, setSelectedVehicleByTrip] = useState<Record<number, string>>({});
  const [driverPhoneOverride, setDriverPhoneOverride] = useState<string | null>(null);
  const driverPhone = driverPhoneOverride ?? (user?.phone || '');
  const [gpsWatchTripId, setGpsWatchTripId] = useState<number | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const [wakeLockState, setWakeLockState] = useState<'active' | 'unsupported' | 'idle'>('idle');
  const [banner, setBanner] = useState('');
  const [err, setErr] = useState('');

  const [newVehicle, setNewVehicle] = useState({
    registrationNumber: '',
    category: 'ICU',
    displayName: '',
    contactPhone: '',
    baseFare: '',
    perKmRate: '',
  });

  const tripsQ = useQuery<StaffTrip[]>({
    queryKey: ['ambulance-driver-trips'],
    queryFn: () => ambulanceApi.listTrips(),
    refetchInterval: 4000,
  });

  const fleetQ = useQuery<AmbulanceVehicle[]>({
    queryKey: ['ambulance-fleet'],
    queryFn: () => ambulanceApi.getFleet(),
    refetchInterval: 10_000,
  });

  const fleet = useMemo(() => fleetQ.data ?? [], [fleetQ.data]);
  const trips = useMemo(() => tripsQ.data ?? [], [tripsQ.data]);

  const incomingRequests = useMemo(() => trips.filter((t) => t.status === 'REQUESTED'), [trips]);
  const activeDispatches = useMemo(
    () => trips.filter((t) => ['DISPATCHED', 'AT_PICKUP', 'EN_ROUTE'].includes(t.status)),
    [trips],
  );
  const pastTrips = useMemo(
    () => trips.filter((t) => ['COMPLETED', 'CANCELLED'].includes(t.status)),
    [trips],
  );

  // Screen Wake Lock while on duty with active trip or live GPS watch
  useEffect(() => {
    const shouldKeepAwake = canOperate && (gpsWatchTripId != null || activeDispatches.length > 0);
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } })
      : null;

    if (!nav?.wakeLock) {
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      if (!shouldKeepAwake || document.visibilityState !== 'visible') return;
      try {
        const sentinel = await nav.wakeLock!.request('screen');
        if (cancelled) {
          void sentinel.release();
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockState('active');
      } catch {
        setWakeLockState('unsupported');
      }
    };

    const release = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {
          // ignore
        }
        wakeLockRef.current = null;
      }
      if (!shouldKeepAwake) {
        setWakeLockState('idle');
      }
    };

    if (shouldKeepAwake) {
      void acquire();
    } else {
      void release();
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && shouldKeepAwake) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void release();
    };
  }, [canOperate, gpsWatchTripId, activeDispatches.length]);

  const extractErr = (e: unknown, fallback: string) => {
    const ex = e as { response?: { data?: { detail?: string; message?: string; error?: string } } };
    return ex?.response?.data?.detail || ex?.response?.data?.message || ex?.response?.data?.error || fallback;
  };

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['ambulance-driver-trips'] });
    qc.invalidateQueries({ queryKey: ['ambulance-fleet'] });
  };

  const acceptMut = useMutation({
    mutationFn: ({ tripId, payload }: { tripId: number; payload: { ambulanceId?: number; contactPhone?: string; currentLat?: number; currentLng?: number } }) =>
      ambulanceApi.acceptTrip(tripId, payload),
    onSuccess: (updated: StaffTrip) => {
      setErr('');
      setBanner(`Accepted request ${updated.bookingReference}. Patient can now see ${updated.driverPhone} and live GPS once shared.`);
      refreshAll();
    },
    onError: (e) => setErr(extractErr(e, 'Could not accept ambulance request.')),
  });

  const statusMut = useMutation({
    mutationFn: ({ tripId, status }: { tripId: number; status: string }) =>
      ambulanceApi.updateTripStatus(tripId, status),
    onSuccess: (updated: StaffTrip) => {
      setErr('');
      setBanner(`Trip ${updated.bookingReference} moved to ${updated.statusLabel}.`);
      if (['COMPLETED', 'CANCELLED'].includes(updated.status) && gpsWatchTripId === updated.id) {
        setGpsWatchTripId(null);
      }
      refreshAll();
    },
    onError: (e) => setErr(extractErr(e, 'Could not update trip status.')),
  });

  const locationMut = useMutation({
    mutationFn: ({ tripId, lat, lng }: { tripId: number; lat: number; lng: number }) =>
      ambulanceApi.updateLocation(tripId, lat, lng),
    onSuccess: (updated: StaffTrip) => {
      setErr('');
      setBanner(`Real GPS sent for ${updated.bookingReference} (${Number(updated.currentLat).toFixed(4)}, ${Number(updated.currentLng).toFixed(4)}).`);
      refreshAll();
    },
    onError: (e) => setErr(extractErr(e, 'Could not update live coordinates.')),
  });

  const createVehicleMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => ambulanceApi.createVehicle(body),
    onSuccess: () => {
      setErr('');
      setNewVehicle({ registrationNumber: '', category: 'ICU', displayName: '', contactPhone: '', baseFare: '', perKmRate: '' });
      setBanner('Ambulance added to hospital fleet.');
      refreshAll();
    },
    onError: (e) => setErr(extractErr(e, 'Could not create ambulance vehicle.')),
  });

  const vehicleStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => ambulanceApi.updateVehicleStatus(id, status),
    onSuccess: () => refreshAll(),
    onError: (e) => setErr(extractErr(e, 'Could not update ambulance status.')),
  });

  // Live browser GPS watch effect
  useEffect(() => {
    if (watchIdRef.current != null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (gpsWatchTripId == null || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        ambulanceApi
          .updateLocation(gpsWatchTripId, Number(pos.coords.latitude.toFixed(6)), Number(pos.coords.longitude.toFixed(6)))
          .then(() => {
            qc.invalidateQueries({ queryKey: ['ambulance-driver-trips'] });
            qc.invalidateQueries({ queryKey: ['ambulance-fleet'] });
          })
          .catch(() => {
            /* ignore transient watch push errors */
          });
      },
      () => {
        setErr('Unable to stream real GPS from this browser. Enable location permission and try again.');
        setGpsWatchTripId(null);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10_000 },
    );
    return () => {
      if (watchIdRef.current != null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [gpsWatchTripId, qc]);

  const handleAccept = (trip: StaffTrip) => {
    setErr('');
    const chosenIdRaw = selectedVehicleByTrip[trip.id];
    const availableMatching = fleet.filter((a) => a.status === 'AVAILABLE' && a.category === trip.requestedCategory);
    const chosenId = chosenIdRaw
      ? Number(chosenIdRaw)
      : availableMatching[0]?.id ?? fleet.find((a) => a.status === 'AVAILABLE')?.id;

    const chosenVehicle = fleet.find((a) => a.id === chosenId);
    const phone = driverPhone.trim() || chosenVehicle?.contactPhone || '';

    const submitAccept = (lat?: number, lng?: number) => {
      acceptMut.mutate({
        tripId: trip.id,
        payload: {
          ...(chosenId ? { ambulanceId: chosenId } : {}),
          ...(phone ? { contactPhone: phone } : {}),
          ...(lat != null && lng != null ? { currentLat: lat, currentLng: lng } : {}),
        },
      });
    };

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => submitAccept(Number(pos.coords.latitude.toFixed(6)), Number(pos.coords.longitude.toFixed(6))),
        () => submitAccept(),
        { enableHighAccuracy: true, timeout: 2500 },
      );
    } else {
      submitAccept();
    }
  };

  const handleShareGpsOnce = (trip: StaffTrip) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErr('Browser GPS is not supported on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locationMut.mutate({
          tripId: trip.id,
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => setErr('Browser location permission denied or unavailable.'),
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  const wakeSupported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in (navigator as unknown as Record<string, unknown>);

  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="crumb">
            <Link to="/app/dashboard">Home</Link> / Ambulance Dispatch
          </div>
          <div className="eyebrow">Emergency Fleet &amp; Driver Console</div>
          <h1>Ambulance Dispatch &amp; Live Driver Tracking</h1>
          <p>
            Accept incoming patient emergency requests, share your ambulance contact phone, and stream real GPS location to the patient tracker.
          </p>
        </div>
      </section>

      <div className="page space-y-6">
        {canOperate && (
          <div className="px-4 py-3 rounded-xl text-xs bg-amber-50 border border-amber-200 text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert size={16} className="text-amber-700 shrink-0" />
              <span>
                Keep this page open and your screen unlocked while on duty so real-time GPS continues updating for the patient.
              </span>
            </div>
            <span className={wakeLockState === 'active' ? 'chip ok text-[11px]' : 'chip info text-[11px]'}>
              {wakeLockState === 'active'
                ? 'Screen Wake Lock: Active'
                : !wakeSupported || wakeLockState === 'unsupported'
                ? 'Keep Screen Awake Manually'
                : 'Wake Lock Ready'}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('dispatch')}
              className={`btn text-xs ${tab === 'dispatch' ? '' : 'ghost'}`}
            >
              <Siren size={14} />
              <span>Requests &amp; Active Trips ({incomingRequests.length + activeDispatches.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('fleet')}
              className={`btn text-xs ${tab === 'fleet' ? '' : 'ghost'}`}
            >
              <Truck size={14} />
              <span>Ambulance Fleet ({fleet.length})</span>
            </button>
          </div>
          <button type="button" onClick={refreshAll} className="btn ghost text-xs">
            <RefreshCw size={13} className={tripsQ.isFetching ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>

        {banner && (
          <div className="px-4 py-3 rounded-xl text-sm bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center gap-2">
            <CheckCircle2 size={16} />
            <span>{banner}</span>
          </div>
        )}
        {err && (
          <div role="alert" className="px-4 py-3 rounded-xl text-sm bg-red-50 border border-red-200 text-red-800">
            {err}
          </div>
        )}

        {tab === 'dispatch' ? (
          <div className="space-y-6">
            {canOperate && (
              <div className="card flex flex-wrap items-end gap-4">
                <div className="field flex-1 min-w-[220px]">
                  <label htmlFor="drv-phone">Driver / Ambulance Contact Phone (shared with patient upon acceptance)</label>
                  <input
                    id="drv-phone"
                    type="tel"
                    placeholder="e.g. +91-98300-77101"
                    value={driverPhone}
                    onChange={(e) => setDriverPhoneOverride(e.target.value)}
                  />
                </div>
                <div className="text-xs pb-2" style={{ color: 'var(--muted)' }}>
                  Signed in as <strong>{user?.fullName || user?.username}</strong>
                </div>
              </div>
            )}

            {/* Incoming Requests */}
            <section className="space-y-3">
              <h2 className="text-base font-semibold m-0 flex items-center gap-2">
                <Siren size={17} className="text-red-600" />
                <span>Incoming Patient Requests ({incomingRequests.length})</span>
              </h2>
              {incomingRequests.length === 0 ? (
                <div className="card text-sm" style={{ color: 'var(--muted)' }}>
                  No pending ambulance requests right now. New emergency bookings appear here automatically every 4 seconds.
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {incomingRequests.map((trip) => {
                    const availableFleet = fleet.filter((a) => a.status === 'AVAILABLE');
                    return (
                      <div key={trip.id} className="card border-red-200 bg-rose-50/40 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-red-600 text-white">
                            {trip.bookingReference}
                          </span>
                          <span className="chip info text-xs">{trip.requestedCategory.replace('_', '-')} Requested</span>
                        </div>
                        <div>
                          <div className="font-semibold text-base">{trip.callerName}</div>
                          <a href={`tel:${trip.callerPhone}`} className="text-xs font-medium text-red-700 inline-flex items-center gap-1">
                            <PhoneCall size={12} /> {trip.callerPhone}
                          </a>
                          <div className="text-xs mt-2 space-y-1" style={{ color: 'var(--muted)' }}>
                            <div><strong>Pickup:</strong> {trip.pickupAddress}</div>
                            <div><strong>Destination:</strong> {trip.destination}</div>
                            {trip.emergencyNotes && <div><strong>Notes:</strong> {trip.emergencyNotes}</div>}
                          </div>
                        </div>

                        {canOperate && (
                          <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--line)' }}>
                            <div className="field">
                              <label className="text-xs">Assign Ambulance Vehicle</label>
                              <select
                                value={selectedVehicleByTrip[trip.id] || ''}
                                onChange={(e) => setSelectedVehicleByTrip((p) => ({ ...p, [trip.id]: e.target.value }))}
                              >
                                <option value="">
                                  Auto-select available {trip.requestedCategory.replace('_', '-')} ambulance
                                </option>
                                {availableFleet.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.registrationNumber} · {a.category} ({a.contactPhone || 'Hospital Phone'})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={acceptMut.isPending}
                                onClick={() => handleAccept(trip)}
                                className="btn bg-emerald-600 hover:bg-emerald-700 text-white border-0 text-xs flex-1"
                              >
                                <CheckCircle2 size={14} />
                                <span>{acceptMut.isPending ? 'Accepting…' : 'Accept Request & Share Contact'}</span>
                              </button>
                              {isElevatedRole && (
                                <button
                                  type="button"
                                  onClick={() => statusMut.mutate({ tripId: trip.id, status: 'CANCELLED' })}
                                  className="btn ghost text-xs"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Active Dispatches */}
            <section className="space-y-3">
              <h2 className="text-base font-semibold m-0 flex items-center gap-2">
                <MapPin size={17} style={{ color: 'var(--green-700)' }} />
                <span>Active Dispatches &amp; Real GPS ({activeDispatches.length})</span>
              </h2>
              {activeDispatches.length === 0 ? (
                <div className="card text-sm" style={{ color: 'var(--muted)' }}>
                  No active ambulance trips in progress.
                </div>
              ) : (
                <div className="space-y-3">
                  {activeDispatches.map((trip) => {
                    const watching = gpsWatchTripId === trip.id;
                    const assignedToMe = isElevatedRole || trip.driverId === user?.id;
                    return (
                      <div key={trip.id} className="card border-emerald-200 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                                {trip.bookingReference}
                              </span>
                              <span className="chip ok text-xs">{trip.statusLabel}</span>
                              {trip.vehicleNumber && (
                                <span className="chip info text-xs">{trip.vehicleNumber} ({trip.requestedCategory})</span>
                              )}
                            </div>
                            <div className="font-semibold text-base mt-1.5">{trip.callerName} · {trip.callerPhone}</div>
                            <div className="text-xs mt-1 space-y-0.5" style={{ color: 'var(--muted)' }}>
                              <div><strong>Pickup:</strong> {trip.pickupAddress}</div>
                              <div><strong>Destination:</strong> {trip.destination}</div>
                              <div>
                                <strong>Shared Ambulance Contact:</strong> {trip.driverPhone || '—'} ·{' '}
                                <strong>Driver:</strong> {trip.driverName || 'Assigned Driver'}
                              </div>
                            </div>
                          </div>

                          <div className="text-right text-xs font-mono" style={{ color: 'var(--muted)' }}>
                            {trip.currentLat != null && trip.currentLng != null && trip.locationUpdatedAt ? (
                              <>
                                <div className="text-emerald-700 font-semibold flex items-center justify-end gap-1">
                                  <MapPin size={13} />
                                  {Number(trip.currentLat).toFixed(5)}, {Number(trip.currentLng).toFixed(5)}
                                </div>
                                {trip.locationAgeSeconds != null && (
                                  <div>Last updated {trip.locationAgeSeconds}s ago</div>
                                )}
                                {trip.etaMinutes != null && (
                                  <div>Est. {trip.distanceKm} km · ~{trip.etaMinutes} min ETA</div>
                                )}
                              </>
                            ) : (
                              <div>Waiting for real GPS</div>
                            )}
                          </div>
                        </div>

                        {canOperate && assignedToMe ? (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
                            <button
                              type="button"
                              onClick={() => setGpsWatchTripId(watching ? null : trip.id)}
                              className={`btn text-xs ${watching ? 'bg-emerald-700 text-white border-0' : 'ghost'}`}
                            >
                              <Crosshair size={13} />
                              <span>{watching ? 'Stop Auto GPS' : 'Auto-Share Live GPS'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleShareGpsOnce(trip)}
                              className="btn ghost text-xs"
                            >
                              <MapPin size={13} />
                              <span>Send Current GPS</span>
                            </button>

                            <div className="ml-auto flex flex-wrap gap-2">
                              {trip.status === 'DISPATCHED' && (
                                <button
                                  type="button"
                                  onClick={() => statusMut.mutate({ tripId: trip.id, status: 'AT_PICKUP' })}
                                  className="btn text-xs"
                                >
                                  Arrived at Pickup
                                </button>
                              )}
                              {(trip.status === 'DISPATCHED' || trip.status === 'AT_PICKUP') && (
                                <button
                                  type="button"
                                  onClick={() => statusMut.mutate({ tripId: trip.id, status: 'EN_ROUTE' })}
                                  className="btn text-xs"
                                >
                                  Patient Onboard (En Route)
                                </button>
                              )}
                              {(trip.status === 'AT_PICKUP' || trip.status === 'EN_ROUTE') && (
                                <button
                                  type="button"
                                  onClick={() => statusMut.mutate({ tripId: trip.id, status: 'COMPLETED' })}
                                  className="btn bg-emerald-600 text-white border-0 text-xs"
                                >
                                  Complete Trip
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="text-xs pt-2 border-t" style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}>
                            Assigned to {trip.driverName || 'another driver'} (read-only view).
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Recent Completed / Cancelled */}
            {pastTrips.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold m-0" style={{ color: 'var(--muted)' }}>
                  Recent Completed &amp; Cancelled Trips
                </h3>
                <div className="card overflow-x-auto p-0">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b" style={{ borderColor: 'var(--line)' }}>
                        <th className="py-2.5 px-3">Ref</th>
                        <th className="py-2.5 px-3">Patient / Caller</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Vehicle</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pastTrips.slice(0, 10).map((t) => (
                        <tr key={t.id} className="border-b last:border-0" style={{ borderColor: 'var(--line)' }}>
                          <td className="py-2 px-3 font-mono font-semibold">{t.bookingReference}</td>
                          <td className="py-2 px-3">{t.callerName} ({t.callerPhone})</td>
                          <td className="py-2 px-3">{t.requestedCategory}</td>
                          <td className="py-2 px-3">{t.vehicleNumber || '—'}</td>
                          <td className="py-2 px-3">{t.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {canManageFleet && (
              <form
                className="card space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  createVehicleMut.mutate({
                    registrationNumber: newVehicle.registrationNumber,
                    category: newVehicle.category,
                    displayName: newVehicle.displayName || undefined,
                    contactPhone: newVehicle.contactPhone || undefined,
                    baseFare: newVehicle.baseFare ? Number(newVehicle.baseFare) : undefined,
                    perKmRate: newVehicle.perKmRate ? Number(newVehicle.perKmRate) : undefined,
                  });
                }}
              >
                <h2 className="text-base font-semibold m-0 flex items-center gap-2">
                  <Plus size={16} />
                  <span>Add Hospital Ambulance</span>
                </h2>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="field">
                    <label>Registration Number *</label>
                    <input
                      type="text"
                      placeholder="e.g. WB-02-AMB-104"
                      value={newVehicle.registrationNumber}
                      onChange={(e) => setNewVehicle({ ...newVehicle, registrationNumber: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Category *</label>
                    <select
                      value={newVehicle.category}
                      onChange={(e) => setNewVehicle({ ...newVehicle, category: e.target.value })}
                    >
                      <option value="ICU">ICU Ambulance</option>
                      <option value="AC">AC Ambulance</option>
                      <option value="NON_AC">Non-AC Ambulance</option>
                      <option value="NEONATAL">Neonatal Ambulance</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Ambulance Contact Phone *</label>
                    <input
                      type="tel"
                      placeholder="e.g. +91-98300-77101"
                      value={newVehicle.contactPhone}
                      onChange={(e) => setNewVehicle({ ...newVehicle, contactPhone: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="field">
                    <label>Display Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Cardiac ICU Unit 2"
                      value={newVehicle.displayName}
                      onChange={(e) => setNewVehicle({ ...newVehicle, displayName: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Est. Base Fare (INR, optional)</label>
                    <input
                      type="number"
                      placeholder="Leave empty to hide fare"
                      value={newVehicle.baseFare}
                      onChange={(e) => setNewVehicle({ ...newVehicle, baseFare: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Est. Per Km (INR, optional)</label>
                    <input
                      type="number"
                      placeholder="Leave empty to hide fare"
                      value={newVehicle.perKmRate}
                      onChange={(e) => setNewVehicle({ ...newVehicle, perKmRate: e.target.value })}
                    />
                  </div>
                </div>
                <button type="submit" disabled={createVehicleMut.isPending} className="btn text-xs">
                  Add Ambulance to Fleet
                </button>
              </form>
            )}

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {fleet.map((a) => (
                <div key={a.id} className="card space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-sm flex items-center gap-1.5">
                      <Ambulance size={15} className="text-red-600" />
                      {a.registrationNumber}
                    </span>
                    <span className={a.status === 'AVAILABLE' ? 'chip ok text-xs' : 'chip warn text-xs'}>
                      {a.status}
                    </span>
                  </div>
                  <div className="text-sm font-medium">{a.displayName || `${a.category} Ambulance`}</div>
                  <div className="text-xs" style={{ color: 'var(--muted)' }}>
                    Type: <strong>{a.category}</strong> · Contact: <strong>{a.contactPhone || '—'}</strong>
                  </div>
                  {canManageFleet && a.status !== 'ON_TRIP' && (
                    <div className="pt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          vehicleStatusMut.mutate({
                            id: a.id,
                            status: a.status === 'AVAILABLE' ? 'MAINTENANCE' : 'AVAILABLE',
                          })
                        }
                        className="btn ghost text-xs"
                      >
                        {a.status === 'AVAILABLE' ? 'Mark Maintenance' : 'Mark Available'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
