import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import AppShell from './components/AppShell';
import PublicHomePage from './pages/PublicHomePage';
import PublicAboutPage from './pages/PublicAboutPage';
import PublicDoctorsPage from './pages/PublicDoctorsPage';
import PublicDepartmentsPage from './pages/PublicDepartmentsPage';
import PublicLocationsPage from './pages/PublicLocationsPage';
import PublicContactPage from './pages/PublicContactPage';
import LoginPage from './pages/LoginPage';
import PublicBookPage from './pages/PublicBookPage';
import PublicGetTokenPage from './pages/PublicGetTokenPage';
import PublicTrackTokenPage from './pages/PublicTrackTokenPage';
import PublicDisplayPage from './pages/PublicDisplayPage';
import PatientLoginPage from './pages/PatientLoginPage';
import PatientPortalPage from './pages/PatientPortalPage';
import PublicTestBookingPage from './pages/PublicTestBookingPage';
import PublicTestTrackPage from './pages/PublicTestTrackPage';
import PublicAmbulancePage from './pages/PublicAmbulancePage';
import PublicAmbulanceTrackPage from './pages/PublicAmbulanceTrackPage';
import AmbulanceDriverPage from './pages/AmbulanceDriverPage';
import DashboardPage from './pages/DashboardPage';
import PatientsPage from './pages/PatientsPage';
import AppointmentsPage from './pages/AppointmentsPage';
import TestAppointmentsPage from './pages/TestAppointmentsPage';
import EmrPage from './pages/EmrPage';
import BillingPage from './pages/BillingPage';
import IpdPage from './pages/IpdPage';
import PharmacyPage from './pages/PharmacyPage';
import LabPage from './pages/LabPage';
import RadiologyPage from './pages/RadiologyPage';
import InventoryPage from './pages/InventoryPage';
import HrPage from './pages/HrPage';
import ReportsPage from './pages/ReportsPage';
import OrgManagementPage from './pages/OrgManagementPage';
import AdminSettingsPage from './pages/AdminSettingsPage';
import SuperAdminPage from './pages/SuperAdminPage';
import { canAccessRoute, isFeatureEnabled, isSuperAdminRole } from './lib/roles';
import { ShieldAlert, Lock } from 'lucide-react';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

function RoleGuard({ path, children }: { path: string; children: React.ReactNode }) {
  const { user } = useAuth();
  const backTarget = isSuperAdminRole(user?.roles) ? '/app/superadmin' : '/app/dashboard';

  if (!canAccessRoute(user?.roles, path)) {
    return (
      <div className="page max-w-lg mx-auto mt-10">
        <div className="card text-center space-y-3">
          <ShieldAlert className="w-8 h-8 mx-auto" style={{ color: 'var(--warn-fg)' }} />
          <h2 className="text-lg font-medium m-0">Access restricted</h2>
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            Your role ({(user?.roles ?? []).join(', ') || 'USER'}) does not have permission to access <span className="font-mono">{path}</span>.
          </p>
          <Link to={backTarget} className="btn inline-flex justify-center">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  if (!isFeatureEnabled(user?.enabledFeatures, path, user?.roles)) {
    return (
      <div className="page max-w-lg mx-auto mt-10">
        <div className="card text-center space-y-3">
          <Lock className="w-8 h-8 mx-auto" style={{ color: 'var(--warn-fg)' }} />
          <h2 className="text-lg font-medium m-0">Module disabled by subscription</h2>
          <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
            <span className="font-mono">{path}</span> is currently disabled for {user?.tenantName || 'your hospital'} ({user?.plan || 'STARTER'}). Contact ZAQSA Super Admin to enable this module.
          </p>
          <Link to={backTarget} className="btn inline-flex justify-center">
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

function DefaultRedirect() {
  const { user } = useAuth();
  return <Navigate to={isSuperAdminRole(user?.roles) ? '/app/superadmin' : '/app/dashboard'} replace />;
}

function StaffRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

function NotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      <div className="card text-center max-w-md w-full space-y-3">
        <span className="tag">404</span>
        <h1 className="text-xl font-medium m-0">Page not found</h1>
        <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
          The page you requested does not exist or has moved.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Link to="/" className="btn">
            Public Hospital Portal
          </Link>
          <Link to="/app/dashboard" className="btn ghost">
            Staff Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      {/* Public Hospital Website Routes */}
      <Route path="/" element={<PublicHomePage />} />
      <Route path="/about" element={<PublicAboutPage />} />
      <Route path="/doctors" element={<PublicDoctorsPage />} />
      <Route path="/doctors/:id" element={<PublicDoctorsPage />} />
      <Route path="/departments" element={<PublicDepartmentsPage />} />
      <Route path="/departments/:id" element={<PublicDepartmentsPage />} />
      <Route path="/locations" element={<PublicLocationsPage />} />
      <Route path="/contact" element={<PublicContactPage />} />
      <Route path="/token" element={<PublicGetTokenPage />} />
      <Route path="/track" element={<PublicTrackTokenPage />} />
      <Route path="/display/:doctorId" element={<PublicDisplayPage />} />
      <Route path="/book" element={<PublicBookPage />} />
      <Route path="/tests/book" element={<PublicTestBookingPage />} />
      <Route path="/tests/track" element={<PublicTestTrackPage />} />
      <Route path="/ambulance" element={<PublicAmbulancePage />} />
      <Route path="/ambulance/track" element={<PublicAmbulanceTrackPage />} />
      <Route path="/login" element={<LoginPage />} />

      {/* Hospital Slug Routes (/h/:slug/...) & Read-Only Patient Portal */}
      <Route path="/h/:slug" element={<PublicHomePage />} />
      <Route path="/h/:slug/about" element={<PublicAboutPage />} />
      <Route path="/h/:slug/doctors" element={<PublicDoctorsPage />} />
      <Route path="/h/:slug/doctors/:id" element={<PublicDoctorsPage />} />
      <Route path="/h/:slug/departments" element={<PublicDepartmentsPage />} />
      <Route path="/h/:slug/departments/:id" element={<PublicDepartmentsPage />} />
      <Route path="/h/:slug/locations" element={<PublicLocationsPage />} />
      <Route path="/h/:slug/contact" element={<PublicContactPage />} />
      <Route path="/h/:slug/token" element={<PublicGetTokenPage />} />
      <Route path="/h/:slug/track" element={<PublicTrackTokenPage />} />
      <Route path="/h/:slug/display/:doctorId" element={<PublicDisplayPage />} />
      <Route path="/h/:slug/book" element={<PublicBookPage />} />
      <Route path="/h/:slug/tests/book" element={<PublicTestBookingPage />} />
      <Route path="/h/:slug/tests/track" element={<PublicTestTrackPage />} />
      <Route path="/h/:slug/ambulance" element={<PublicAmbulancePage />} />
      <Route path="/h/:slug/ambulance/track" element={<PublicAmbulanceTrackPage />} />
      <Route path="/h/:slug/patient/login" element={<PatientLoginPage />} />
      <Route path="/h/:slug/patient" element={<PatientPortalPage />} />

      {/* Legacy root staff URLs → redirect to /app/... (preserving query/hash) */}
      <Route path="/superadmin" element={<StaffRedirect to="/app/superadmin" />} />
      <Route path="/dashboard" element={<StaffRedirect to="/app/dashboard" />} />
      <Route path="/patients" element={<StaffRedirect to="/app/patients" />} />
      <Route path="/appointments" element={<StaffRedirect to="/app/appointments" />} />
      <Route path="/ambulance" element={<StaffRedirect to="/app/ambulance" />} />
      <Route path="/test-appointments" element={<StaffRedirect to="/app/test-appointments" />} />
      <Route path="/emr" element={<StaffRedirect to="/app/emr" />} />
      <Route path="/billing" element={<StaffRedirect to="/app/billing" />} />
      <Route path="/ipd" element={<StaffRedirect to="/app/ipd" />} />
      <Route path="/pharmacy" element={<StaffRedirect to="/app/pharmacy" />} />
      <Route path="/lab" element={<StaffRedirect to="/app/lab" />} />
      <Route path="/radiology" element={<StaffRedirect to="/app/radiology" />} />
      <Route path="/inventory" element={<StaffRedirect to="/app/inventory" />} />
      <Route path="/hr" element={<StaffRedirect to="/app/hr" />} />
      <Route path="/attendance" element={<StaffRedirect to="/app/attendance" />} />
      <Route path="/reports" element={<StaffRedirect to="/app/reports" />} />
      <Route path="/admin/org" element={<StaffRedirect to="/app/admin/org" />} />
      <Route path="/admin" element={<StaffRedirect to="/app/admin" />} />

      {/* Protected Staff & Super Admin OS Routes (/app/...) */}
      <Route element={<ProtectedRoute />}>
        <Route
          path="/app/*"
          element={
            <AppShell>
              <Routes>
                <Route index element={<DefaultRedirect />} />
                <Route path="superadmin"   element={<RoleGuard path="/superadmin"><SuperAdminPage /></RoleGuard>} />
                <Route path="dashboard"    element={<DashboardPage />} />
                <Route path="patients"     element={<RoleGuard path="/patients"><PatientsPage /></RoleGuard>} />
                <Route path="appointments" element={<RoleGuard path="/appointments"><AppointmentsPage /></RoleGuard>} />
                <Route path="ambulance"    element={<RoleGuard path="/ambulance"><AmbulanceDriverPage /></RoleGuard>} />
                <Route path="test-appointments" element={<RoleGuard path="/test-appointments"><TestAppointmentsPage /></RoleGuard>} />
                <Route path="emr"          element={<RoleGuard path="/emr"><EmrPage /></RoleGuard>} />
                <Route path="billing"      element={<RoleGuard path="/billing"><BillingPage /></RoleGuard>} />
                <Route path="ipd"          element={<RoleGuard path="/ipd"><IpdPage /></RoleGuard>} />
                <Route path="pharmacy"     element={<RoleGuard path="/pharmacy"><PharmacyPage /></RoleGuard>} />
                <Route path="lab"          element={<RoleGuard path="/lab"><LabPage /></RoleGuard>} />
                <Route path="radiology"    element={<RoleGuard path="/radiology"><RadiologyPage /></RoleGuard>} />
                <Route path="inventory"    element={<RoleGuard path="/inventory"><InventoryPage /></RoleGuard>} />
                <Route path="hr"           element={<RoleGuard path="/hr"><HrPage /></RoleGuard>} />
                <Route path="attendance"   element={<RoleGuard path="/attendance"><HrPage initialTab="attendance" /></RoleGuard>} />
                <Route path="reports"      element={<RoleGuard path="/reports"><ReportsPage /></RoleGuard>} />
                <Route path="admin/org"    element={<RoleGuard path="/admin/org"><OrgManagementPage /></RoleGuard>} />
                <Route path="admin"        element={<RoleGuard path="/admin"><AdminSettingsPage /></RoleGuard>} />
                <Route path="*"            element={<DefaultRedirect />} />
              </Routes>
            </AppShell>
          }
        />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
