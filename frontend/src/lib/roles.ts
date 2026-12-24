// Role-based access rules + subscription feature entitlements aligned with ZAQSA 13-role governance structure

const ADMIN = ['HOSPITAL_ADMIN'];
const PLATFORM_OR_ADMIN = ['HOSPITAL_ADMIN', 'SUPER_ADMIN'];
const CLINICAL_LEAD = [
  'DOCTOR',
  'ATTENDING_PHYSICIAN',
  'SENIOR_CLINICIAN',
  'RESIDENT',
  'SURGEON',
  'MEDICAL_DIRECTOR',
  'MEDICAL_SUPERINTENDENT',
];

export interface RoleDefinition {
  role: string;
  slug: string;
  who: string;
  scope: string;
  platformOnly?: boolean;
}

export const PLATFORM_ROLE_STRUCTURE: RoleDefinition[] = [
  { role: 'ZAQSA Super Admin',       slug: 'SUPER_ADMIN',      who: 'ZAQSA team',                 scope: 'Tenants, subscriptions, configurations', platformOnly: true },
  { role: 'Hospital Owner',          slug: 'OWNER',            who: 'Owners, directors',          scope: 'Revenue, expenses, performance, alerts' },
  { role: 'Medical Superintendent',  slug: 'MEDICAL_DIRECTOR', who: 'Medical leadership',         scope: 'Clinical quality and safety' },
  { role: 'Hospital Admin',          slug: 'HOSPITAL_ADMIN',   who: 'Administrators',             scope: 'Entire hospital operations' },
  { role: 'Reception',               slug: 'RECEPTIONIST',     who: 'Front desk',                 scope: 'Registration, appointments, tokens' },
  { role: 'Doctor',                  slug: 'DOCTOR',           who: 'Physicians and consultants', scope: 'Consultation, orders, records' },
  { role: 'Nurse',                   slug: 'NURSE',            who: 'Nursing staff',              scope: 'Ward care, medicines, monitoring' },
  { role: 'Emergency',               slug: 'EMERGENCY',        who: 'Emergency staff',            scope: 'Triage and rapid clinical documentation' },
  { role: 'OT',                      slug: 'OT_COORDINATOR',   who: 'Surgeons and OT staff',      scope: 'Scheduling, readiness and records' },
  { role: 'ICU',                     slug: 'ICU_STAFF',        who: 'Critical-care staff',        scope: 'Monitoring and critical-care documentation' },
  { role: 'Pharmacy',                slug: 'PHARMACIST',       who: 'Pharmacists',                scope: 'Dispensing, inventory and billing' },
  { role: 'Laboratory',              slug: 'LAB_TECH',         who: 'Technicians and pathologists', scope: 'Samples and results' },
  { role: 'Radiology',               slug: 'RADIOLOGIST',      who: 'Radiologists and technicians', scope: 'Imaging and reporting' },
  { role: 'Ambulance Driver',        slug: 'AMBULANCE_DRIVER', who: 'Ambulance fleet drivers',      scope: 'Accept emergency requests and broadcast live GPS' },
];

export const ROUTE_ROLES: Record<string, string[]> = {
  '/': ['*'],
  '/dashboard': ['*'],
  '/superadmin': ['SUPER_ADMIN'],
  '/patients': [...ADMIN, 'OWNER', 'RECEPTIONIST', 'NURSE', 'EMERGENCY', 'ICU_STAFF', 'OT_COORDINATOR', ...CLINICAL_LEAD, 'PHARMACIST', 'LAB_TECH', 'RADIOLOGIST', 'BILLING', 'CLAIMS'],
  '/appointments': [...ADMIN, 'RECEPTIONIST', 'NURSE', 'EMERGENCY', ...CLINICAL_LEAD, 'PATIENT'],
  '/ambulance': [...ADMIN, 'AMBULANCE_DRIVER', 'EMERGENCY', 'RECEPTIONIST'],
  '/test-appointments': [...ADMIN, 'RECEPTIONIST', 'LAB_TECH', 'PATHOLOGIST', 'RADIOLOGIST', 'RADIOLOGY_TECH', ...CLINICAL_LEAD],
  '/emr': [...ADMIN, 'NURSE', 'EMERGENCY', 'ICU_STAFF', 'OT_COORDINATOR', 'PHARMACIST', ...CLINICAL_LEAD],
  '/billing': [...ADMIN, 'OWNER', 'BILLING', 'CASHIER', 'FINANCE', 'FINANCE_ADMIN', 'PHARMACIST', 'CLAIMS'],
  '/ipd': [...ADMIN, 'ADMISSION_CLERK', 'NURSE', 'ICU_STAFF', 'OT_COORDINATOR', 'EMERGENCY', ...CLINICAL_LEAD],
  '/pharmacy': [...ADMIN, 'PHARMACIST'],
  '/lab': [...ADMIN, 'LAB_TECH', 'PATHOLOGIST', 'NURSE', 'EMERGENCY', 'ICU_STAFF', ...CLINICAL_LEAD],
  '/radiology': [...ADMIN, 'RADIOLOGIST', 'RADIOLOGY_TECH', 'NURSE', 'EMERGENCY', 'ICU_STAFF', ...CLINICAL_LEAD],
  '/inventory': [...ADMIN, 'STOREKEEPER', 'PURCHASING', 'CSSD', 'BIOMEDICAL', 'HOUSEKEEPING', 'DIETITIAN', 'BLOOD_BANK', 'PHARMACIST'],
  '/hr': [...ADMIN, 'OWNER', 'HR', 'HR_ADMIN', 'DEPARTMENT_HEAD'],
  '/attendance': [...ADMIN, 'OWNER', 'MEDICAL_DIRECTOR', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'PHARMACIST', 'LAB_TECH', 'RADIOLOGIST', 'EMERGENCY', 'OT_COORDINATOR', 'ICU_STAFF', 'HR', 'HR_ADMIN', 'BILLING'],
  '/reports': [...ADMIN, 'OWNER', 'EXECUTIVE', 'FINANCE', 'FINANCE_ADMIN', 'BILLING', 'HR', 'HR_ADMIN', ...CLINICAL_LEAD],
  '/admin/org': PLATFORM_OR_ADMIN,
  '/admin': PLATFORM_OR_ADMIN,
};

export const ROUTE_FEATURE_MAP: Record<string, string> = {
  '/patients': 'PATIENTS',
  '/appointments': 'APPOINTMENTS',
  '/emr': 'EMR',
  '/ipd': 'IPD',
  '/lab': 'LAB',
  '/radiology': 'RADIOLOGY',
  '/pharmacy': 'PHARMACY',
  '/billing': 'BILLING',
  '/inventory': 'INVENTORY',
  '/hr': 'HR_ATTENDANCE',
  '/attendance': 'HR_ATTENDANCE',
  '/reports': 'REPORTS',
};

export function hasAnyRole(userRoles: string[] | undefined, allowed: string[]): boolean {
  if (allowed.includes('*')) return true;
  const set = new Set((userRoles ?? []).map((r) => String(r).toUpperCase()));
  return allowed.some((r) => set.has(r));
}

export function isSuperAdminRole(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ['SUPER_ADMIN']);
}

export function isAmbulanceDriverRole(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ['AMBULANCE_DRIVER']);
}

export function normalizeStaffPath(path: string): string {
  if (path === '/app') return '/dashboard';
  if (path.startsWith('/app/')) return path.slice(4);
  return path;
}

export function isFeatureEnabled(
  enabledFeatures: string[] | undefined,
  path: string,
  userRoles?: string[],
): boolean {
  if (isSuperAdminRole(userRoles)) return true;
  const key = ROUTE_FEATURE_MAP[normalizeStaffPath(path)];
  if (!key) return true;
  if (!enabledFeatures) return true;
  return enabledFeatures.includes(key);
}

export function canAccessRoute(userRoles: string[] | undefined, path: string): boolean {
  const allowed = ROUTE_ROLES[normalizeStaffPath(path)];
  if (!allowed) return true;
  return hasAnyRole(userRoles, allowed);
}

export function isAdminRole(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ADMIN);
}

export function isDoctorRole(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, CLINICAL_LEAD);
}

export function isReceptionistOnly(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ['RECEPTIONIST']) && !isAdminRole(userRoles) && !isDoctorRole(userRoles);
}

export function canWritePatients(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ['HOSPITAL_ADMIN', 'RECEPTIONIST', 'NURSE', 'EMERGENCY', 'ICU_STAFF', 'OT_COORDINATOR', ...CLINICAL_LEAD]);
}

export function canManageBiometrics(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, [...ADMIN, 'HR', 'HR_ADMIN', 'DEPARTMENT_HEAD']);
}

export function canViewReports(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, ROUTE_ROLES['/reports']);
}

export function canViewRevenue(userRoles?: string[]): boolean {
  return hasAnyRole(userRoles, [...ADMIN, 'OWNER', 'EXECUTIVE', 'FINANCE', 'FINANCE_ADMIN', 'BILLING']);
}
