import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { ChevronDown, Mail, MapPin, Menu, Phone, Search, Siren, X } from 'lucide-react';
import { ZaqsaLogo, ZaqsaMark } from './ZaqsaLogo';
import { ServerWakeupBanner } from './ServerWakeupBanner';
import { usePublicHospital, usePublicHref, useHospitalSlug } from '../public/usePublicData';
import { getHospitalSlugFromPath, getPatientLoginPath } from '../public/publicUrl';
import '../public/public.css';
import clsx from 'clsx';

const PRIMARY_NAV = [
  { label: 'Home', href: '/' },
  { label: 'About', href: '/about' },
  { label: 'Find a Doctor', href: '/doctors' },
  { label: 'Specialties', href: '/departments' },
  { label: 'Locations', href: '/locations' },
];

export default function PublicShell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const pubHref = usePublicHref();
  const activeSlug = useHospitalSlug();
  const { data: hospitalData, isError: hospitalError, error: hospitalErrObj } = usePublicHospital();

  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const hospital = hospitalData?.hospital;
  const branches = hospitalData?.branches ?? [];
  const hospitalName = hospital?.name || (activeSlug ? 'Hospital Portal' : 'Hospital Care Portal');
  const queueMode = Boolean(hospital?.queueMode);
  const effectivePatientSlug = activeSlug || hospital?.slug || 'aarogya-demo';
  const patientLoginHref = getPatientLoginPath(effectivePatientSlug);
  const isHospitalNotFound =
    Boolean(activeSlug) &&
    hospitalError &&
    (hospitalErrObj as { response?: { status?: number } })?.response?.status === 404;

  const strippedPath = getHospitalSlugFromPath(location.pathname)
    ? location.pathname.replace(/^\/h\/[^/]+/i, '') || '/'
    : location.pathname;

  const isActive = (href: string) =>
    href === '/'
      ? strippedPath === '/'
      : strippedPath === href || strippedPath.startsWith(`${href}/`);

  const handleSearchClick = () => {
    const pill = document.getElementById('pub-home-search');
    if (pill && location.pathname === '/') {
      pill.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const firstSelect = pill.querySelector('select');
      firstSelect?.focus();
    } else {
      navigate(pubHref('/doctors'));
    }
  };

  const hasContactStrip = Boolean(
    hospital?.contactPhone || hospital?.emergencyPhone || hospital?.contactEmail || hospital?.address || branches.some((b) => b.phone),
  );

  return (
    <div className="public-theme min-h-screen flex flex-col">
      {/* Section 1: Maroon Top Strip (36px) */}
      <div className="pub-strip">
        <div className="pub-strip-inner">
          <div className="pub-strip-left">
            {hospital?.emergencyPhone && (
              <a href={`tel:${hospital.emergencyPhone}`} className="pub-strip-item">
                <Phone size={13} strokeWidth={1.75} />
                <span>Emergency: {hospital.emergencyPhone}</span>
              </a>
            )}
            {hospital?.contactPhone && (
              <a href={`tel:${hospital.contactPhone}`} className="pub-strip-item">
                <Phone size={13} strokeWidth={1.75} />
                <span>{hospital.contactPhone}</span>
              </a>
            )}
            {hospital?.contactEmail && (
              <a href={`mailto:${hospital.contactEmail}`} className="pub-strip-item">
                <Mail size={13} strokeWidth={1.75} />
                <span>{hospital.contactEmail}</span>
              </a>
            )}
            <Link to={pubHref('/contact')} className="pub-strip-item">
              <MapPin size={13} strokeWidth={1.75} />
              <span>Contact Us</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 ml-auto flex-wrap">
            <Link to={pubHref(queueMode ? '/token' : '/doctors')} className="pub-strip-cta">
              {queueMode ? 'Get a Token' : 'Book Appointment'}
            </Link>
            <Link to={pubHref('/ambulance')} className="pub-emergency-btn" aria-label="Emergency Ambulance Booking">
              <Siren size={13} strokeWidth={2.2} />
              <span>Emergency Ambulance</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Section 2: Main White Navigation Bar (64px) */}
      <header className="pub-bar">
        <div className="pub-bar-inner">
          <Link
            to={pubHref('/')}
            className="brand-mark !shrink min-w-0 max-w-full"
            onClick={() => setMobileOpen(false)}
          >
            {hospital?.logoUrl ? (
              <span className="inline-flex items-center gap-2 sm:gap-2.5 min-w-0 max-w-full">
                <img
                  src={hospital.logoUrl}
                  alt={`${hospitalName} logo`}
                  className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg object-contain shrink-0"
                />
                <span className="inline-flex flex-col leading-tight min-w-0">
                  <span
                    className="font-semibold text-[13.5px] sm:text-[15px] truncate"
                    style={{ color: 'var(--ink)' }}
                  >
                    {hospitalName}
                  </span>
                  <span className="text-[10.5px] sm:text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                    {hospital?.establishedYear ? `Est. ${hospital.establishedYear} · ` : ''}
                    Handled by <b style={{ color: 'var(--green-700)' }}>ZAQSA Hospital OS</b>
                  </span>
                </span>
              </span>
            ) : (
              <ZaqsaLogo subtitle={hospitalName} size="md" />
            )}
          </Link>

          <nav aria-label="Public hospital navigation" className="pub-nav">
            {PRIMARY_NAV.map((item) => (
              <Link
                key={item.href}
                to={pubHref(item.href)}
                className={clsx('pub-nav-link', isActive(item.href) && 'on')}
              >
                {item.label}
              </Link>
            ))}

            <div
              className="pub-dropdown"
              onMouseLeave={() => setMoreOpen(false)}
            >
              <button
                type="button"
                className="pub-dropdown-btn"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((v) => !v)}
              >
                <span>More</span>
                <ChevronDown size={14} strokeWidth={2} />
              </button>
              {moreOpen && (
                <div className="pub-dropdown-menu" role="menu">
                  <Link
                    to={pubHref('/contact')}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    Contact &amp; Directions
                  </Link>
                  <Link
                    to={pubHref(queueMode ? '/token' : '/doctors')}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    {queueMode ? 'Get OPD Token' : 'OPD Slot Booking'}
                  </Link>
                  {queueMode && (
                    <Link
                      to={pubHref('/track')}
                      className="pub-dropdown-item"
                      onClick={() => setMoreOpen(false)}
                    >
                      Track My Token
                    </Link>
                  )}
                  <Link
                    to={pubHref('/ambulance')}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    Book Emergency Ambulance
                  </Link>
                  <Link
                    to={pubHref('/ambulance/track')}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    Track Live Ambulance
                  </Link>
                  <Link
                    to={patientLoginHref}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    Patient Login
                  </Link>
                  <Link
                    to={user ? '/app/dashboard' : '/login'}
                    className="pub-dropdown-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    {user ? 'Staff Dashboard' : 'Staff Login'}
                  </Link>
                </div>
              )}
            </div>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to={pubHref('/ambulance')}
              className="pub-bar-emergency"
              title="Book Emergency Ambulance (ICU, AC, Non-AC)"
            >
              <Siren size={14} strokeWidth={2.2} />
              <span className="hidden sm:inline">Emergency</span>
            </Link>

            <button
              type="button"
              className="pub-search-trigger"
              onClick={handleSearchClick}
              aria-label="Find a doctor or department"
              title="Find a doctor"
            >
              <Search size={18} strokeWidth={1.85} />
            </button>

            <button
              type="button"
              className="pub-mobile-btn"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileOpen && (
          <div className="pub-mobile-drawer">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              {([
                ...PRIMARY_NAV,
                { label: 'Emergency Ambulance', href: '/ambulance' },
                { label: 'Track Ambulance', href: '/ambulance/track' },
                ...(queueMode ? [{ label: 'Track My Token', href: '/track' }] : []),
                { label: 'Contact Us', href: '/contact' },
                { label: 'Patient Login', href: patientLoginHref },
                { label: user ? 'Staff Dashboard' : 'Staff Login', href: user ? '/app/dashboard' : '/login' },
              ]).map((item) => (
                <Link
                  key={item.href}
                  to={item.href.startsWith('/app') || item.href === '/login' || item.href.startsWith('/h/') ? item.href : pubHref(item.href)}
                  onClick={() => setMobileOpen(false)}
                  className={clsx(
                    'px-3 py-2.5 rounded-lg text-sm font-medium no-underline',
                    isActive(item.href) ? 'bg-[#fdeef2] text-[#8c173c]' : 'text-[#1a1618]',
                  )}
                >
                  {item.label}
                </Link>
              ))}
              <Link
                to={pubHref(queueMode ? '/token' : '/doctors')}
                onClick={() => setMobileOpen(false)}
                className="pub-btn-maroon mt-2 w-full"
              >
                {queueMode ? 'Get a Token' : 'Book Appointment'}
              </Link>
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">
        <ServerWakeupBanner className="max-w-[1200px] mx-auto my-3 px-4" />
        {isHospitalNotFound ? (
          <div className="max-w-md mx-auto my-14 px-4">
            <div className="card text-center space-y-3">
              <span className="tag">404</span>
              <h1 className="text-xl font-semibold m-0">Hospital not found</h1>
              <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                No active hospital matches <span className="font-mono">{activeSlug}</span>.
              </p>
              <div className="pt-2">
                <Link to="/" className="btn">
                  Back to Default Portal
                </Link>
              </div>
            </div>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Section 12: Peach Contact Strip (only populated with real tenant/branch data) */}
      {hasContactStrip && (
        <section className="pub-contact-strip" aria-label="Hospital contact information">
          <div className="pub-container">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {hospital?.contactPhone && (
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--pub-muted)' }}>
                    Hospital Contact
                  </div>
                  <a
                    href={`tel:${hospital.contactPhone}`}
                    className="block mt-1 text-lg font-semibold no-underline hover:underline"
                    style={{ color: 'var(--pub-ink)' }}
                  >
                    {hospital.contactPhone}
                  </a>
                </div>
              )}

              {branches[0]?.phone && branches[0].phone !== hospital?.contactPhone && (
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--pub-muted)' }}>
                    {branches[0].name}
                  </div>
                  <a
                    href={`tel:${branches[0].phone}`}
                    className="block mt-1 text-lg font-semibold no-underline hover:underline"
                    style={{ color: 'var(--pub-ink)' }}
                  >
                    {branches[0].phone}
                  </a>
                </div>
              )}

              {hospital?.contactEmail && (
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--pub-muted)' }}>
                    Patient Enquiries
                  </div>
                  <a
                    href={`mailto:${hospital.contactEmail}`}
                    className="block mt-1 text-lg font-semibold no-underline hover:underline break-all"
                    style={{ color: 'var(--pub-ink)' }}
                  >
                    {hospital.contactEmail}
                  </a>
                </div>
              )}

              {hospital?.address && (
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--pub-muted)' }}>
                    Main Address
                  </div>
                  <div className="mt-1 text-sm font-medium" style={{ color: 'var(--pub-ink)' }}>
                    {hospital.address}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Section 13: Maroon 4-Column Footer */}
      <footer className="pub-footer">
        <div className="pub-container">
          <div className="pub-footer-grid">
            <div>
              <div className="pub-footer-heading">For Patients</div>
              <Link to={pubHref('/doctors')} className="pub-footer-link">Find a Doctor</Link>
              <Link to={pubHref('/departments')} className="pub-footer-link">Specialties</Link>
              <Link to={pubHref(queueMode ? '/token' : '/book')} className="pub-footer-link">
                {queueMode ? 'Get OPD Token' : 'OPD Slot Booking'}
              </Link>
              {queueMode && (
                <Link to={pubHref('/track')} className="pub-footer-link">Track My Token</Link>
              )}
              <Link to={pubHref('/locations')} className="pub-footer-link">Branch Locations</Link>
              <Link to={patientLoginHref} className="pub-footer-link">Patient Login</Link>
            </div>

            <div>
              <div className="pub-footer-heading">Hospital</div>
              <Link to={pubHref('/about')} className="pub-footer-link">About {hospitalName}</Link>
              <Link to={pubHref('/contact')} className="pub-footer-link">Contact Us</Link>
              <Link to={user ? '/app/dashboard' : '/login'} className="pub-footer-link">
                {user ? 'Staff Dashboard' : 'Staff & Admin Login'}
              </Link>
            </div>

            <div>
              <div className="pub-footer-heading">Outpatient Care</div>
              <Link to={pubHref('/doctors')} className="pub-footer-link">Live OPD Schedules</Link>
              <Link to={pubHref('/departments')} className="pub-footer-link">Clinical Departments</Link>
            </div>

            <div>
              <div className="pub-footer-heading">Branches</div>
              {branches.length > 0 ? (
                branches.map((b) => (
                  <Link key={b.id} to={pubHref('/locations')} className="pub-footer-link">
                    {b.name}{b.city ? `, ${b.city}` : ''}
                  </Link>
                ))
              ) : (
                <Link to={pubHref('/locations')} className="pub-footer-link">View Hospital Campuses</Link>
              )}
              {hospital?.address && (
                <div className="mt-3 text-xs leading-relaxed" style={{ color: 'rgba(255,255,255,0.78)' }}>
                  <div className="font-semibold text-white">{hospitalName}</div>
                  <div>{hospital.address}</div>
                </div>
              )}
            </div>
          </div>

          <div className="pub-footer-bottom">
            <span>{hospitalName} · Public Care Portal</span>
            <span className="inline-flex items-center gap-2 bg-white/95 text-[#1a1618] px-3 py-1 rounded-full text-xs font-medium shadow-sm">
              <ZaqsaMark size={15} />
              <span>
                Handled &amp; Powered by <strong style={{ color: 'var(--green-700)' }}>ZAQSA Hospital OS</strong>
              </span>
            </span>
          </div>
          {hospital?.isDemo === true && (
            <div
              className="mt-3 pt-3 text-center text-xs"
              style={{ borderTop: '1px solid rgba(255,255,255,0.16)', color: 'rgba(255,255,255,0.88)' }}
            >
              Demonstration data. All names, numbers and photos are fictional.
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
