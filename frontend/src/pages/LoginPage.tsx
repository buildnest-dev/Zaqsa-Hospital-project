import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { AlertCircle, Ambulance, Calendar, ArrowLeft, Eye, EyeOff, Stethoscope } from 'lucide-react';
import { ZaqsaLogo } from '../components/ZaqsaLogo';
import { ServerWakeupBanner } from '../components/ServerWakeupBanner';
import { usePublicHospital } from '../public/usePublicData';

export default function LoginPage() {
  const { login } = useAuth();
  const { data: hospitalData } = usePublicHospital();
  const queueMode = Boolean(hospitalData?.hospital?.queueMode);
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: '', password: '', tenantId: '1', mfaCode: '' });
  const [portalSection, setPortalSection] = useState<'staff' | 'driver'>('staff');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const loggedUser = await login(form.username, form.password, Number(form.tenantId), form.mfaCode || undefined);
      if (loggedUser?.roles?.includes('SUPER_ADMIN')) {
        navigate('/app/superadmin');
      } else if (loggedUser?.roles?.includes('AMBULANCE_DRIVER')) {
        navigate('/app/ambulance');
      } else {
        navigate('/app/dashboard');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'MFA_REQUIRED') {
        setMfaRequired(true);
        setLoading(false);
        return;
      }
      const ex = err as { response?: { status?: number; data?: { error?: string; detail?: string; message?: string } } };
      if (!ex?.response || (ex.response.status && ex.response.status >= 502)) {
        setError('Authentication service is still starting up or unreachable. Wait a few seconds after Docker starts and try again.');
      } else {
        setError(ex?.response?.data?.detail ?? ex?.response?.data?.error ?? ex?.response?.data?.message ?? 'Login failed. Check credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      {/* Top Dark Green Strip */}
      <div className="strip">
        <div className="strip-inner">
          <span>ZAQSA Hospital OS</span>
          <div className="strip-links">
            <Link to="/" className="strip-link inline-flex items-center gap-1">
              <ArrowLeft size={12} />
              Public Hospital Portal
            </Link>
          </div>
        </div>
      </div>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-center">
            <ZaqsaLogo subtitle="Hospital Operating System & Multi-Tenant Console" size="lg" />
          </div>

          {/* Harbor Sign-In Card */}
          <section className="card space-y-5">
            <div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl mb-3" style={{ background: 'var(--bg)', border: '1px solid var(--line)' }}>
                <button
                  type="button"
                  onClick={() => setPortalSection('staff')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-all ${
                    portalSection === 'staff' ? 'bg-white shadow-sm' : 'bg-transparent opacity-75'
                  }`}
                  style={{ color: portalSection === 'staff' ? 'var(--green-800)' : 'var(--muted)' }}
                >
                  <Stethoscope size={14} />
                  <span>Hospital Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPortalSection('driver')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-all ${
                    portalSection === 'driver' ? 'bg-white shadow-sm' : 'bg-transparent opacity-75'
                  }`}
                  style={{ color: portalSection === 'driver' ? '#b91c1c' : 'var(--muted)' }}
                >
                  <Ambulance size={14} />
                  <span>Ambulance Driver</span>
                </button>
              </div>

              <span className="tag" style={portalSection === 'driver' ? { background: '#fef2f2', color: '#b91c1c', borderColor: '#fecaca' } : undefined}>
                {portalSection === 'driver' ? 'Emergency Dispatch · Driver Portal' : 'Staff & Platform Access'}
              </span>
              <h2 className="text-[20px] font-medium mt-2 mb-1">
                {portalSection === 'driver' ? 'Ambulance Driver Sign In' : 'Sign in to your account'}
              </h2>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                {portalSection === 'driver'
                  ? 'Enter your Hospital Tenant ID and driver account to accept patient ambulance requests and share live GPS.'
                  : 'Hospital staff enter their Hospital Tenant ID; ZAQSA Super Admins access all tenants via Tenant 1.'}
              </p>
            </div>

            <ServerWakeupBanner />

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 px-4 py-3 text-sm"
                style={{
                  borderRadius: 'var(--radius)',
                  border: '1px solid var(--alert)',
                  background: 'var(--alert-bg)',
                  color: 'var(--alert)',
                }}
              >
                <AlertCircle size={17} strokeWidth={1.75} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="field">
                <label htmlFor="login-tenant">Hospital Tenant ID</label>
                <input
                  id="login-tenant"
                  type="number"
                  value={form.tenantId}
                  onChange={(e) => setForm({ ...form, tenantId: e.target.value })}
                  min={1}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="login-username">Username</label>
                <input
                  id="login-username"
                  type="text"
                  placeholder="Enter your username"
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  required
                  autoComplete="username"
                />
              </div>

              <div className="field">
                <label htmlFor="login-password">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    style={{ paddingRight: '42px' }}
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded cursor-pointer border-0 bg-transparent inline-flex items-center justify-center"
                    style={{ color: 'var(--muted)' }}
                  >
                    {showPassword ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}
                  </button>
                </div>
              </div>

              {mfaRequired && (
                <div className="field">
                  <label htmlFor="login-mfa">MFA Code</label>
                  <input
                    id="login-mfa"
                    type="text"
                    placeholder="6-digit TOTP code"
                    value={form.mfaCode}
                    onChange={(e) => setForm({ ...form, mfaCode: e.target.value })}
                    maxLength={6}
                    autoFocus
                  />
                </div>
              )}

              <button type="submit" className="btn w-full" disabled={loading}>
                {loading ? 'Signing in…' : mfaRequired ? 'Verify MFA' : 'Sign in'}
              </button>
            </form>

            <div className="pt-4 space-y-2 text-center" style={{ borderTop: '1px solid var(--line)' }}>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                New or returning patient?
              </p>
              <Link to={queueMode ? '/token' : '/book'} className="btn ghost w-full text-[13px]">
                <Calendar size={16} strokeWidth={1.75} />
                <span>
                  {queueMode
                    ? 'Patient Self-Registration & Get a Token'
                    : 'Patient Self-Registration & Book Appointment'}
                </span>
              </Link>
              {queueMode && (
                <Link to="/track" className="link text-xs inline-flex justify-center">
                  Already have a token? Track live
                </Link>
              )}
            </div>
          </section>

          <p className="text-center text-xs m-0" style={{ color: 'var(--muted)' }}>
            ZAQSA Hospital OS · Multi-Tenant SaaS Platform
          </p>
        </div>
      </main>
    </div>
  );
}
