import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import PublicShell from '../components/PublicShell';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { publicApi } from '../lib/api';
import { PUBLIC_CONTENT } from '../public/content.js';
import {
  useHospitalSlug,
  usePublicDepartments,
  usePublicDoctors,
  usePublicHospital,
  usePublicHref,
} from '../public/usePublicData';
import { getPatientLoginPath, renderDepartmentIcon } from '../public/publicUrl';
import {
  Building2,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  HeartPulse,
  Hospital,
  MapPin,
  PhoneCall,
  Search,
  Stethoscope,
} from 'lucide-react';
import clsx from 'clsx';

function doctorInitials(name: string): string {
  const parts = String(name || '')
    .replace(/^Dr\.?\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function PublicHomePage() {
  const navigate = useNavigate();
  const pubHref = usePublicHref();
  const activeSlug = useHospitalSlug();
  const { data: hospitalData, isLoading: loadingHospital } = usePublicHospital();
  const { data: departments = [], isLoading: loadingDepts, refetch: refetchDepts } = usePublicDepartments();
  const { data: doctors = [], isLoading: loadingDocs, refetch: refetchDocs } = usePublicDoctors();

  const hospital = hospitalData?.hospital;
  const branches = hospitalData?.branches ?? [];
  const stats = hospitalData?.stats;
  const hospitalName = hospital?.name || (activeSlug ? 'Hospital Portal' : 'Hospital Care Portal');
  const patientLoginHref = getPatientLoginPath(activeSlug || hospital?.slug || 'aarogya-demo');
  const queueMode = Boolean(hospital?.queueMode);
  const effectiveSlug = activeSlug || hospital?.slug || '';
  const registeredPatientBookingLoginHref = `${getPatientLoginPath(effectiveSlug || 'aarogya-demo')}?next=${encodeURIComponent(`/h/${effectiveSlug || 'aarogya-demo'}/patient?tab=book-test`)}`;

  const testCatalogQ = useQuery<{
    catalog: { id: number; name: string; category: string; department: string; price: number; preparationInstructions?: string | null }[];
  }>({
    queryKey: ['public-home-test-catalog', effectiveSlug],
    queryFn: () => publicApi.getPublicTestCatalog(effectiveSlug),
    enabled: Boolean(effectiveSlug),
  });
  const testCatalog = testCatalogQ.data?.catalog ?? [];
  const facilities = Array.isArray(hospital?.facilities) ? hospital.facilities : [];

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [activeLocIdx, setActiveLocIdx] = useState(0);

  const visibleSearchDepts = useMemo(() => {
    if (!selectedBranchId) return departments;
    return departments.filter((d) => String(d.branchId) === selectedBranchId);
  }, [departments, selectedBranchId]);

  const visibleSearchDocs = useMemo(() => {
    return doctors.filter((doc) => {
      if (selectedBranchId && String(doc.branchId) !== selectedBranchId) return false;
      if (selectedDeptId && String(doc.departmentId) !== selectedDeptId) return false;
      return true;
    });
  }, [doctors, selectedBranchId, selectedDeptId]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedDoctorId) {
      navigate(pubHref(`/doctors/${selectedDoctorId}`));
      return;
    }
    const qs = new URLSearchParams();
    if (selectedBranchId) qs.set('branchId', selectedBranchId);
    if (selectedDeptId) qs.set('dept', selectedDeptId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    navigate(pubHref(`/doctors${suffix}`));
  };

  // Real DB stats only — hide any missing/zero value
  const statItems = [
    stats?.totalBeds ? { label: 'Hospital beds', value: String(stats.totalBeds), tone: 'periwinkle' } : null,
    stats?.branchCount ? { label: 'Campus locations', value: String(stats.branchCount), tone: 'ice' } : null,
    stats?.departmentCount ? { label: 'Clinical units', value: String(stats.departmentCount), tone: 'lavender' } : null,
    stats?.doctorCount ? { label: 'Active doctors', value: String(stats.doctorCount), tone: 'pink' } : null,
    hospital?.establishedYear ? { label: 'Established', value: String(hospital.establishedYear), tone: 'periwinkle' } : null,
  ].filter(Boolean).slice(0, 4) as { label: string; value: string; tone: string }[];

  const selectedBranch = branches[activeLocIdx] ?? branches[0] ?? null;

  return (
    <PublicShell>
      <div className="pub-container">
        <ServerWakeupBanner />
        {/* Section 3: Centered Pill Search Bar */}
        <form
          id="pub-home-search"
          onSubmit={handleSearchSubmit}
          className="pub-pill-search"
          aria-label="Search locations, departments and doctors"
        >
          <div className="pub-pill-field">
            <label htmlFor="home-search-loc">Location</label>
            <select
              id="home-search-loc"
              value={selectedBranchId}
              onChange={(e) => {
                setSelectedBranchId(e.target.value);
                setSelectedDeptId('');
                setSelectedDoctorId('');
              }}
            >
              <option value="">All locations</option>
              {branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}{b.city ? ` (${b.city})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="pub-pill-field">
            <label htmlFor="home-search-dept">Department</label>
            <select
              id="home-search-dept"
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setSelectedDoctorId('');
              }}
            >
              <option value="">All departments</option>
              {visibleSearchDepts.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="pub-pill-field">
            <label htmlFor="home-search-doc">Doctor</label>
            <select
              id="home-search-doc"
              value={selectedDoctorId}
              onChange={(e) => setSelectedDoctorId(e.target.value)}
            >
              <option value="">Any doctor</option>
              {visibleSearchDocs.map((doc) => (
                <option key={doc.id} value={String(doc.id)}>
                  {doc.fullName}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" className="pub-pill-go" aria-label="Search doctors">
            <Search size={18} strokeWidth={2} />
          </button>
        </form>

        {/* Section 4: Two-Column Hero (Left: 2/3 rounded visual, Right: 1/3 pink panel) */}
        <section className="pub-hero-grid" aria-label="Hospital hero">
          <div className="pub-hero-visual">
            {hospital?.heroImageUrl ? (
              <img
                src={hospital.heroImageUrl}
                alt={hospitalName}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <>
                <span className="pub-hero-placeholder-badge">{hospitalName}</span>
                <div className="pub-hero-center-block">
                  <Hospital size={34} strokeWidth={1.6} className="mx-auto mb-2" />
                  <div className="text-lg font-semibold">{hospitalName}</div>
                  <div className="text-xs mt-1 opacity-80">
                    {PUBLIC_CONTENT.emptyState.noHeroImage}
                  </div>
                </div>
              </>
            )}

            <div className="pub-hero-caption relative z-10">
              <h1 className="text-2xl sm:text-3xl font-semibold m-0 text-white">
                {hospital?.heroHeadline || hospitalName}
              </h1>
              {(hospital?.heroSubline || hospital?.tagline) && (
                <p className="text-sm mt-1.5 mb-0 text-white/90">
                  {hospital.heroSubline || hospital.tagline}
                </p>
              )}
            </div>
          </div>

          <aside className="pub-hero-panel" aria-label="Quick patient actions">
            <Link to={pubHref(queueMode ? '/token' : '/doctors')} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <CalendarCheck size={16} strokeWidth={1.9} />
              </span>
              <span>{queueMode ? 'Get a Token' : 'Book Appointment'}</span>
            </Link>

            {queueMode && (
              <Link to={pubHref('/track')} className="pub-pink-pill">
                <span className="pub-pink-pill-ico">
                  <HeartPulse size={16} strokeWidth={1.9} />
                </span>
                <span>Track My Token</span>
              </Link>
            )}

            <Link to={pubHref('/doctors')} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <Stethoscope size={16} strokeWidth={1.9} />
              </span>
              <span>Find a Doctor</span>
            </Link>

            <Link to={pubHref('/departments')} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <HeartPulse size={16} strokeWidth={1.9} />
              </span>
              <span>Our Specialties</span>
            </Link>

            <Link to={pubHref('/locations')} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <MapPin size={16} strokeWidth={1.9} />
              </span>
              <span>Locations</span>
            </Link>

            <Link to={pubHref('/contact')} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <PhoneCall size={16} strokeWidth={1.9} />
              </span>
              <span>Contact Us</span>
            </Link>

            <Link to={patientLoginHref} className="pub-pink-pill">
              <span className="pub-pink-pill-ico">
                <Building2 size={16} strokeWidth={1.9} />
              </span>
              <span>Patient Login</span>
            </Link>
          </aside>
        </section>

        {/* Section 5: Intro & Verified Stats Arch */}
        <section className="pub-intro">
          <h2 className="text-2xl sm:text-3xl font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
            {hospital?.tagline || hospitalName}
          </h2>
          {hospital?.aboutText && (
            <p className="text-sm sm:text-base max-w-2xl mx-auto mt-3 mb-5 leading-relaxed" style={{ color: 'var(--pub-muted)' }}>
              {hospital.aboutText}
            </p>
          )}
          {facilities.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2 max-w-2xl mx-auto mt-3 mb-6">
              {facilities.map((fac) => (
                <span
                  key={fac}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full border"
                  style={{ borderColor: 'var(--pub-line)', background: '#fff', color: 'var(--pub-ink)' }}
                >
                  <CheckCircle2 size={12} style={{ color: 'var(--pub-maroon)' }} />
                  {fac}
                </span>
              ))}
            </div>
          )}
          <div className="mt-4">
            <Link to={pubHref('/about')} className="pub-btn-maroon">
              More About Us
            </Link>
          </div>

          <div className="pub-arch-wrap">
            <div className="pub-arch-col">
              {statItems.slice(0, 2).map((item) => (
                <div key={item.label} className={clsx('pub-stat-badge', item.tone)}>
                  <div className="text-2xl font-bold tabular-nums" style={{ color: 'var(--pub-ink)' }}>
                    {item.value}
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--pub-muted)' }}>
                    {item.label}
                  </div>
                </div>
              ))}
            </div>

            <div className="pub-arch-campus">
              {hospital?.campusImageUrl ? (
                <img
                  src={hospital.campusImageUrl}
                  alt={`${hospitalName} campus`}
                  className="w-full h-48 object-cover rounded-xl"
                />
              ) : (
                <>
                  <Building2 size={36} strokeWidth={1.5} style={{ color: 'var(--pub-maroon)' }} />
                  <div className="font-semibold mt-3 text-base" style={{ color: 'var(--pub-ink)' }}>
                    {hospitalName}
                  </div>
                  {hospital?.address && (
                    <div className="text-xs mt-1" style={{ color: 'var(--pub-muted)' }}>
                      {hospital.address}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="pub-arch-col">
              {statItems.slice(2, 4).map((item) => (
                <div key={item.label} className={clsx('pub-stat-badge', item.tone)}>
                  <div className="text-2xl font-bold tabular-nums" style={{ color: 'var(--pub-ink)' }}>
                    {item.value}
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--pub-muted)' }}>
                    {item.label}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Section 6: Peach Band — Our Specialties */}
      <section className="pub-peach-band" aria-label="Our specialties">
        <div className="pub-container">
          <div className="text-center mb-8">
            <h2 className="text-2xl sm:text-3xl font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
              Our Specialties
            </h2>
            <p className="text-sm mt-2 mb-0" style={{ color: 'var(--pub-muted)' }}>
              Active clinical units delivering outpatient and hospital care
            </p>
          </div>

          {loadingDepts ? (
            <div className="pub-spec-grid">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="skeleton-mint h-[72px] rounded-xl" />
              ))}
            </div>
          ) : departments.length === 0 ? (
            <div className="empty-mint space-y-3 bg-white">
              <p className="text-sm m-0" style={{ color: 'var(--pub-muted)' }}>
                No active specialties found right now.
              </p>
              <button type="button" className="btn ghost" onClick={() => refetchDepts()}>
                Refresh specialties
              </button>
            </div>
          ) : (
            <div className="pub-spec-grid">
              {departments.slice(0, 9).map((dept) => (
                <Link key={dept.id} to={pubHref(`/departments/${dept.id}`)} className="pub-spec-card">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="pub-pink-pill-ico">
                      {renderDepartmentIcon(dept.iconKey, 17)}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-[15px] truncate">{dept.name}</div>
                      <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--pub-muted)' }}>
                        {dept.summary || `${dept.type} · ${dept.code}`}
                      </div>
                    </div>
                  </div>
                  <ChevronRight size={17} style={{ color: 'var(--pub-muted)', flexShrink: 0 }} />
                </Link>
              ))}
            </div>
          )}

          <div className="text-center mt-8">
            <Link to={pubHref('/departments')} className="pub-btn-maroon">
              View All Specialties
            </Link>
          </div>
        </div>
      </section>

      {/* Section 6b: Book a Test or Health Checkup */}
      <section className="pub-container pt-14" aria-label="Book a test or health checkup">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
              Book a Test or Health Checkup
            </h2>
            <p className="text-sm mt-1.5 mb-0" style={{ color: 'var(--pub-muted)' }}>
              Diagnostic lab tests, imaging scans, and preventive packages at {hospitalName} · Pay at the counter
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={registeredPatientBookingLoginHref} className="pub-btn-pill-outline">
              I am a registered patient
            </Link>
            <Link to={pubHref('/tests/book')} className="pub-btn-maroon">
              Book as guest
            </Link>
            <Link to={pubHref('/tests/track')} className="pub-btn-pill-outline">
              Track Test Token
            </Link>
          </div>
        </div>

        {testCatalogQ.isLoading ? (
          <div className="pub-spec-grid">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton-mint h-[120px] rounded-xl" />
            ))}
          </div>
        ) : testCatalog.length === 0 ? (
          <div className="empty-mint text-sm" style={{ color: 'var(--pub-muted)' }}>
            Diagnostic packages are currently configured at the hospital reception desk.
          </div>
        ) : (
          <div className="pub-spec-grid">
            {testCatalog.slice(0, 6).map((item) => (
              <div key={item.id} className="pub-spec-card flex-col items-stretch justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-[15px]">{item.name}</span>
                    <span className="text-xs font-semibold shrink-0" style={{ color: 'var(--pub-maroon)' }}>
                      INR {item.price}
                    </span>
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--pub-muted)' }}>
                    {item.category} · {item.department}
                  </div>
                  {item.preparationInstructions && (
                    <div className="text-xs line-clamp-2" style={{ color: 'var(--pub-muted)' }}>
                      {item.preparationInstructions}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Link
                    to={pubHref(`/tests/book?catalogId=${item.id}`)}
                    className="pub-btn-pill-outline text-xs"
                  >
                    Book as guest
                  </Link>
                  <Link
                    to={`${getPatientLoginPath(effectiveSlug || 'aarogya-demo')}?next=${encodeURIComponent(`/h/${effectiveSlug || 'aarogya-demo'}/patient?tab=book-test&catalogId=${item.id}`)}`}
                    className="text-xs font-medium hover:underline"
                    style={{ color: 'var(--pub-maroon)' }}
                  >
                    Patient login →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="pub-container py-14 space-y-16">
        {/* Section 7: Our Team of Specialists */}
        <section aria-label="Our team of specialists">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl sm:text-3xl font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
                Our Team of Specialists
              </h2>
              <p className="text-sm mt-1.5 mb-0" style={{ color: 'var(--pub-muted)' }}>
                {queueMode
                  ? 'Meet active doctors and view today’s live OPD queue & timings'
                  : 'Meet active doctors available for live outpatient slot booking'}
              </p>
            </div>
            <Link to={pubHref('/doctors')} className="pub-btn-maroon">
              View All Doctors
            </Link>
          </div>

          {loadingDocs ? (
            <div className="pub-doc-grid">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton-mint h-[300px] rounded-xl" />
              ))}
            </div>
          ) : doctors.length === 0 ? (
            <div className="empty-mint space-y-3">
              <p className="text-sm m-0" style={{ color: 'var(--pub-muted)' }}>
                No consultant doctors found in the public directory.
              </p>
              <button type="button" className="btn ghost" onClick={() => refetchDocs()}>
                Refresh directory
              </button>
            </div>
          ) : (
            <div className="pub-doc-grid">
              {doctors.slice(0, 4).map((doc) => (
                <div key={doc.id} className="pub-doc-card">
                  <div className="pub-doc-avatar">
                    {doc.photoUrl ? (
                      <img
                        src={doc.photoUrl}
                        alt={doc.fullName}
                        className="w-20 h-20 rounded-full object-cover border"
                        style={{ borderColor: 'var(--pub-line)' }}
                      />
                    ) : (
                      <div
                        className="w-16 h-16 rounded-full flex items-center justify-center font-semibold text-lg"
                        style={{ background: '#ffffff', color: 'var(--pub-maroon)', border: '1px solid var(--pub-line)' }}
                      >
                        {doctorInitials(doc.fullName)}
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <h3 className="text-[16px] font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
                        {doc.fullName}
                      </h3>
                      <div className="text-xs mt-1" style={{ color: 'var(--pub-muted)' }}>
                        {doc.specialization || doc.departmentName || 'Outpatient Consultant'}
                        {doc.designation ? ` · ${doc.designation}` : ''}
                      </div>
                      {doc.qualification && (
                        <div className="text-xs mt-1 font-medium" style={{ color: 'var(--pub-muted)' }}>
                          {doc.qualification}
                        </div>
                      )}
                      {doc.experienceYears ? (
                        <div className="text-[11px] mt-1 font-medium" style={{ color: 'var(--pub-maroon)' }}>
                          {doc.experienceYears} years experience
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Link
                        to={pubHref(queueMode ? `/token?doctorId=${doc.id}` : `/doctors/${doc.id}`)}
                        className="pub-btn-pill-outline"
                      >
                        {queueMode ? 'Get a token' : 'Book Now'}
                      </Link>
                      <Link
                        to={pubHref(`/doctors/${doc.id}`)}
                        aria-label={`View ${doc.fullName}`}
                        className="p-1.5 rounded-full hover:bg-[#fdeef2]"
                        style={{ color: 'var(--pub-muted)' }}
                      >
                        <ChevronRight size={18} />
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 8c: Locations */}
        {(loadingHospital || branches.length > 0) && (
          <section aria-label="Hospital locations">
            <div className="text-center mb-8">
              <h2 className="text-2xl sm:text-3xl font-semibold m-0" style={{ color: 'var(--pub-ink)' }}>
                Our Locations
              </h2>
              <p className="text-sm mt-2 mb-0" style={{ color: 'var(--pub-muted)' }}>
                Explore active {hospitalName} campuses and contact points
              </p>
            </div>

            {loadingHospital ? (
              <div className="skeleton-mint h-[260px] rounded-2xl" />
            ) : (
              <div className="pub-loc-grid">
                <div className="space-y-3">
                  {branches.map((branch, idx) => (
                    <button
                      key={branch.id}
                      type="button"
                      onClick={() => setActiveLocIdx(idx)}
                      className={clsx('pub-loc-tab', idx === activeLocIdx && 'on')}
                    >
                      <span className="pub-pink-pill-ico">
                        <MapPin size={17} strokeWidth={1.85} />
                      </span>
                      <div>
                        <div className="font-semibold text-sm" style={{ color: 'var(--pub-ink)' }}>
                          {branch.name}
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--pub-muted)' }}>
                          {[branch.city, branch.state].filter(Boolean).join(', ') || branch.code}
                        </div>
                      </div>
                    </button>
                  ))}

                  <div className="pt-2">
                    <Link to={pubHref('/locations')} className="pub-btn-maroon">
                      View All Locations
                    </Link>
                  </div>
                </div>

                {selectedBranch && (
                  <div className="pub-loc-detail-outer">
                    <div className="pub-loc-detail-card space-y-4">
                      {selectedBranch.imageUrl ? (
                        <img
                          src={selectedBranch.imageUrl}
                          alt={selectedBranch.name}
                          className="w-full h-44 object-cover rounded-xl border"
                          style={{ borderColor: 'var(--pub-line)' }}
                        />
                      ) : (
                        <div
                          className="h-36 rounded-xl flex flex-col items-center justify-center text-center px-4"
                          style={{
                            background: 'linear-gradient(135deg, #fdeef2 0%, #f5f3f4 100%)',
                            border: '1px dashed var(--pub-line)',
                          }}
                        >
                          <Building2 size={28} strokeWidth={1.6} style={{ color: 'var(--pub-maroon)' }} />
                          <div className="font-semibold text-sm mt-2" style={{ color: 'var(--pub-ink)' }}>
                            {selectedBranch.name}
                          </div>
                        </div>
                      )}

                      <div className="space-y-2 text-sm">
                        {(selectedBranch.address || selectedBranch.city || selectedBranch.state || selectedBranch.pincode) && (
                          <div>
                            <div className="text-xs font-semibold" style={{ color: 'var(--pub-ink)' }}>
                              Address
                            </div>
                            <div className="mt-0.5" style={{ color: 'var(--pub-muted)' }}>
                              {[selectedBranch.address, selectedBranch.city, selectedBranch.state, selectedBranch.pincode]
                                .filter(Boolean)
                                .join(', ')}
                            </div>
                          </div>
                        )}

                        {selectedBranch.phone && (
                          <div>
                            <div className="text-xs font-semibold" style={{ color: 'var(--pub-ink)' }}>
                              Phone
                            </div>
                            <a
                              href={`tel:${selectedBranch.phone}`}
                              className="mt-0.5 inline-block font-medium no-underline hover:underline"
                              style={{ color: 'var(--pub-maroon)' }}
                            >
                              {selectedBranch.phone}
                            </a>
                          </div>
                        )}

                        {selectedBranch.email && (
                          <div>
                            <div className="text-xs font-semibold" style={{ color: 'var(--pub-ink)' }}>
                              Email
                            </div>
                            <a
                              href={`mailto:${selectedBranch.email}`}
                              className="mt-0.5 inline-block no-underline hover:underline"
                              style={{ color: 'var(--pub-muted)' }}
                            >
                              {selectedBranch.email}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </PublicShell>
  );
}
