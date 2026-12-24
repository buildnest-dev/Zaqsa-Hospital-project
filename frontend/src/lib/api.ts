import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { getHospitalSlug } from '../public/publicUrl';

const BASE_URL =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  '/api';

const REQUEST_TIMEOUT_MS = 90_000;
const SLOW_SERVER_DELAY_MS = 5_000;

type RetryConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _networkRetry?: boolean;
  _slowTimer?: number;
  _markedSlow?: boolean;
  _silentWakeup?: boolean;
};

type SilentOption = { silentWakeup?: boolean };

type SlowListener = (waking: boolean) => void;
const slowListeners = new Set<SlowListener>();
let slowRequestCount = 0;

export function subscribeSlowServer(listener: SlowListener): () => void {
  slowListeners.add(listener);
  listener(slowRequestCount > 0);
  return () => {
    slowListeners.delete(listener);
  };
}

function notifySlowListeners() {
  const waking = slowRequestCount > 0;
  slowListeners.forEach((fn) => fn(waking));
}

function clearSlowFlag(config?: RetryConfig) {
  if (!config) return;
  if (config._slowTimer !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(config._slowTimer);
    config._slowTimer = undefined;
  }
  if (config._markedSlow) {
    config._markedSlow = false;
    slowRequestCount = Math.max(0, slowRequestCount - 1);
    notifySlowListeners();
  }
}

function attachColdStartHandlers(client: AxiosInstance) {
  client.interceptors.request.use((config) => {
    const cfg = config as RetryConfig;
    if (!cfg._silentWakeup && typeof window !== 'undefined' && cfg._slowTimer === undefined) {
      cfg._slowTimer = window.setTimeout(() => {
        cfg._markedSlow = true;
        slowRequestCount += 1;
        notifySlowListeners();
      }, SLOW_SERVER_DELAY_MS);
    }
    return config;
  });

  client.interceptors.response.use(
    (res) => {
      clearSlowFlag(res.config as RetryConfig);
      return res;
    },
    async (error) => {
      const original = error?.config as RetryConfig | undefined;
      clearSlowFlag(original);

      const method = String(original?.method || 'get').toLowerCase();
      const isTimeoutOrNetwork =
        !axios.isCancel(error) &&
        (!error?.response || error?.code === 'ECONNABORTED' || error?.code === 'ERR_NETWORK');

      if (original && method === 'get' && !original._networkRetry && isTimeoutOrNetwork) {
        original._networkRetry = true;
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return client(original);
      }

      return Promise.reject(error);
    },
  );
}

export const api = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

attachColdStartHandlers(api);

// Attach JWT from localStorage on every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (config.data instanceof FormData && config.headers) {
    delete config.headers['Content-Type'];
  }
  return config;
});

// Auto-refresh on 401 (never hijack login/refresh errors or hard-reload /login)
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const url = String(original?.url || '');
    const isAuthAttempt = url.includes('/auth/login') || url.includes('/auth/refresh');
    if (error.response?.status === 401 && !original?._retry && !isAuthAttempt) {
      original._retry = true;
      const refreshToken = localStorage.getItem('refreshToken');
      if (refreshToken) {
        try {
          const { data } = await axios.post(`${BASE_URL}/auth/refresh`, { refreshToken });
          localStorage.setItem('accessToken', data.accessToken);
          localStorage.setItem('refreshToken', data.refreshToken);
          original.headers.Authorization = `Bearer ${data.accessToken}`;
          return api(original);
        } catch {
          localStorage.clear();
          if (window.location.pathname !== '/login') window.location.href = '/login';
        }
      } else {
        localStorage.clear();
        if (window.location.pathname !== '/login') window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// ── Auth ───────────────────────────────────────────────────────────────────
export const authApi = {
  login: (body: { username: string; password: string; tenantId: number; mfaCode?: string }) =>
    api.post('/auth/login', body).then((r) => r.data),
  logout: () =>
    api.post('/auth/logout', { refreshToken: localStorage.getItem('refreshToken') }),
  register: (body: Record<string, unknown>) =>
    api.post('/auth/register', body).then((r) => r.data),
  setupMfa: () =>
    api.post('/auth/mfa/setup').then((r) => r.data),
  verifyMfa: (code: string) =>
    api.post('/auth/mfa/verify', { code }).then((r) => r.data),
  getEntitlements: () =>
    api.get('/auth/entitlements').then((r) => r.data),
};

// ── ZAQSA Super Admin ──────────────────────────────────────────────────────
export const superAdminApi = {
  getRoles: () =>
    api.get('/auth/superadmin/roles').then((r) => r.data),
  getFeatures: () =>
    api.get('/auth/superadmin/features').then((r) => r.data),
  listTenants: () =>
    api.get('/auth/superadmin/tenants').then((r) => r.data),
  getTenant: (id: number) =>
    api.get(`/auth/superadmin/tenants/${id}`).then((r) => r.data),
  createTenant: (body: Record<string, unknown>) =>
    api.post('/auth/superadmin/tenants', body).then((r) => r.data),
  updateSubscription: (id: number, body: Record<string, unknown>) =>
    api.put(`/auth/superadmin/tenants/${id}/subscription`, body).then((r) => r.data),
  updateFeatures: (id: number, features: Record<string, boolean>) =>
    api.put(`/auth/superadmin/tenants/${id}/features`, features).then((r) => r.data),
  updateTenantStatus: (id: number, status: string) =>
    api.put(`/auth/superadmin/tenants/${id}/status`, { status }).then((r) => r.data),
};

// ── Org Management ─────────────────────────────────────────────────────────
export const orgApi = {
  listBranches: (tenantId: number) =>
    api.get('/auth/admin/branches', { params: { tenantId } }).then((r) => r.data),
  createBranch: (body: Record<string, unknown>) =>
    api.post('/auth/admin/branches', body).then((r) => r.data),
  updateBranch: (id: number, tenantId: number, body: Record<string, unknown>) =>
    api.put(`/auth/admin/branches/${id}`, body, { params: { tenantId } }).then((r) => r.data),

  listDepartments: (branchId: number) =>
    api.get('/auth/admin/departments', { params: { branchId } }).then((r) => r.data),
  createDepartment: (body: Record<string, unknown>) =>
    api.post('/auth/admin/departments', body).then((r) => r.data),

  listRoles: (tenantId: number) =>
    api.get('/auth/admin/roles', { params: { tenantId } }).then((r) => r.data),
  createRole: (body: Record<string, unknown>) =>
    api.post('/auth/admin/roles', body).then((r) => r.data),

  listUsers: (tenantId: number, page = 0, size = 20) =>
    api.get('/auth/admin/users', { params: { tenantId, page, size } }).then((r) => r.data),
  getUser: (id: number, tenantId: number) =>
    api.get(`/auth/admin/users/${id}`, { params: { tenantId } }).then((r) => r.data),
  createUser: (body: Record<string, unknown>) =>
    api.post('/auth/admin/users', body).then((r) => r.data),
  updateUser: (id: number, tenantId: number, body: Record<string, unknown>) =>
    api.put(`/auth/admin/users/${id}`, body, { params: { tenantId } }).then((r) => r.data),
  assignRoles: (id: number, tenantId: number, roleSlugs: string[]) =>
    api.put(`/auth/admin/users/${id}/roles`, { roleSlugs }, { params: { tenantId } }).then((r) => r.data),
  deleteUser: (id: number, tenantId: number) =>
    api.delete(`/auth/admin/users/${id}`, { params: { tenantId } }).then((r) => r.data),
  getQueueSettings: (tenantId: number) =>
    api.get('/auth/admin/queue-settings', { params: { tenantId } }).then((r) => r.data),
  updateQueueSettings: (tenantId: number, body: { queueMode?: boolean; queueOpeningMinutesBefore?: number; timezone?: string }) =>
    api.put('/auth/admin/queue-settings', body, { params: { tenantId } }).then((r) => r.data),
};

// ── Patients ───────────────────────────────────────────────────────────────
export const patientApi = {
  search: (q: string, page = 0, size = 50) =>
    api.get('/patients/search', { params: { q, page, size } }).then((r) => r.data),
  get: (id: string) =>
    api.get(`/patients/${id}`).then((r) => r.data),
  getByUhid: (uhid: string) =>
    api.get(`/patients/uhid/${encodeURIComponent(uhid)}`).then((r) => r.data),
  register: (body: Record<string, unknown>) =>
    api.post('/patients', body).then((r) => r.data),
  update: (id: string, body: Record<string, unknown>) =>
    api.put(`/patients/${id}`, body).then((r) => r.data),
  getConfig: () =>
    api.get('/patients/config').then((r) => r.data),
  updateConfig: (body: Record<string, unknown>) =>
    api.put('/patients/config', body).then((r) => r.data),
  verifyBloodGroup: (id: string, body: { bloodGroup?: string; verified: boolean; verifiedBy?: string }) =>
    api.put(`/patients/${id}/blood-group/verify`, body).then((r) => r.data),
  updateAllergyStatus: (id: string, allergyStatus: 'KNOWN' | 'NONE_KNOWN' | 'UNKNOWN') =>
    api.put(`/patients/${id}/allergy-status`, { allergyStatus }).then((r) => r.data),
  getAllergies: (id: string) =>
    api.get(`/patients/${id}/allergies`).then((r) => r.data),
  addAllergy: (id: string, body: Record<string, unknown>) =>
    api.post(`/patients/${id}/allergies`, body).then((r) => r.data),
  getConsents: (id: string) =>
    api.get(`/patients/${id}/consents`).then((r) => r.data),
  addConsent: (id: string, body: Record<string, unknown>) =>
    api.post(`/patients/${id}/consents`, body).then((r) => r.data),
  revokeConsent: (id: string, consentId: string, reason?: string) =>
    api.put(`/patients/${id}/consents/${consentId}/revoke`, { reason }).then((r) => r.data),
  listDocuments: (id: string) =>
    api.get(`/patients/${id}/documents`).then((r) => r.data),
  uploadDocument: (id: string, formData: FormData) =>
    api.post(`/patients/${id}/documents`, formData).then((r) => r.data),
  downloadDocumentBlob: (id: string, docId: string) =>
    api.get(`/patients/${id}/documents/${docId}/download`, { responseType: 'blob' }).then((r) => r.data as Blob),
  deleteDocument: (id: string, docId: string) =>
    api.delete(`/patients/${id}/documents/${docId}`).then((r) => r.data),
  uploadPhoto: (id: string, formData: FormData) =>
    api.post(`/patients/${id}/photo`, formData).then((r) => r.data),
  downloadPhotoBlob: (id: string) =>
    api.get(`/patients/${id}/photo`, { responseType: 'blob' }).then((r) => r.data as Blob),
  checkDuplicates: (body: Record<string, unknown>) =>
    api.post('/patients/duplicates/check', body).then((r) => r.data),
  listDuplicateClusters: () =>
    api.get('/patients/duplicates').then((r) => r.data),
  mergePatients: (body: {
    sourcePatientId: string;
    targetPatientId: string;
    reason?: string;
    mergedBy?: string;
    preferSourceDemographics?: boolean;
  }) => api.post('/patients/merge', body).then((r) => r.data),
};

// ── Appointments ───────────────────────────────────────────────────────────
export const appointmentApi = {
  getSlots: (doctorId: number, date: string) =>
    api.get('/slots', { params: { doctorId, date } }).then((r) => r.data),
  createSlots: (slots: Record<string, unknown>[]) =>
    api.post('/slots', slots).then((r) => r.data),
  blockSlot: (id: number, reason?: string) =>
    api.delete(`/slots/${id}`, { params: { reason } }).then((r) => r.data),
  book: (body: Record<string, unknown>) =>
    api.post('/appointments', body).then((r) => r.data),
  getDepartmentQueue: (departmentId: number, date?: string) =>
    api.get(`/appointments/queue/${departmentId}`, { params: date ? { date } : undefined }).then((r) => r.data),
  getDoctorAppointments: (doctorId: number, date?: string) =>
    api.get(`/appointments/doctor/${doctorId}`, { params: date ? { date } : undefined }).then((r) => r.data),
  updateStatus: (id: number, body: { status: string; reason?: string; updatedBy?: string }) =>
    api.put(`/appointments/${id}/status`, body).then((r) => r.data),
  generateToken: (id: number) =>
    api.post(`/appointments/${id}/token`).then((r) => r.data),
};

// ── OPD Token Queue & Doctor Weekly Timings ────────────────────────────────
export const queueApi = {
  getTimings: (doctorId: number) =>
    api.get('/queue/timings', { params: { doctorId } }).then((r) => r.data),
  saveTimings: (doctorId: number, entries: Record<string, unknown>[]) =>
    api.put(`/queue/timings/${doctorId}`, { entries }).then((r) => r.data),
  getDoctorToday: (doctorId: number, date?: string) =>
    api.get(`/queue/doctors/${doctorId}/today`, { params: date ? { date } : undefined }).then((r) => r.data),
  updateSessionStatus: (doctorId: number, sessionId: number, status: 'NOT_STARTED' | 'RUNNING' | 'PAUSED' | 'CLOSED') =>
    api.post(`/queue/doctors/${doctorId}/session`, { sessionId, status }).then((r) => r.data),
  issueToken: (body: Record<string, unknown>) =>
    api.post('/queue/tokens', body).then((r) => r.data),
  callToken: (id: number) =>
    api.post(`/queue/tokens/${id}/call`).then((r) => r.data),
  completeToken: (id: number) =>
    api.post(`/queue/tokens/${id}/complete`).then((r) => r.data),
  skipToken: (id: number) =>
    api.post(`/queue/tokens/${id}/skip`).then((r) => r.data),
  recallToken: (id: number) =>
    api.post(`/queue/tokens/${id}/recall`).then((r) => r.data),
  cancelToken: (id: number) =>
    api.post(`/queue/tokens/${id}/cancel`).then((r) => r.data),
  completeAndCallNext: (doctorId: number, sessionId: number) =>
    api.post(`/queue/doctors/${doctorId}/complete-and-call-next`, { sessionId }).then((r) => r.data),
  getTodaySummary: () =>
    api.get('/queue/summary/today').then((r) => r.data),
  resetDemoQueue: () =>
    api.post('/queue/demo/reset', {}).then((r) => r.data),
};

// ── EMR ────────────────────────────────────────────────────────────────────
export const emrApi = {
  openEncounter: (body: Record<string, unknown>) =>
    api.post('/emr/encounters', body).then((r) => r.data),
  getEncounter: (id: string) =>
    api.get(`/emr/encounters/${id}`).then((r) => r.data),
  getPatientEncounters: (patientId: string) =>
    api.get(`/emr/encounters/patient/${patientId}`).then((r) => r.data),
  closeEncounter: (id: string, closedBy: string) =>
    api.put(`/emr/encounters/${id}/close`, null, { params: { closedBy } }).then((r) => r.data),
  getVitals: (encounterId: string) =>
    api.get(`/emr/vitals/encounter/${encounterId}`).then((r) => r.data),
  recordVitals: (body: Record<string, unknown>) =>
    api.post('/emr/vitals', body).then((r) => r.data),
  getNotes: (encounterId: string) =>
    api.get(`/emr/notes/encounter/${encounterId}`).then((r) => r.data),
  createNote: (body: Record<string, unknown>) =>
    api.post('/emr/notes', body).then((r) => r.data),
  signNote: (id: string, body: { signerId: string; signerRole: string }) =>
    api.post(`/emr/notes/${id}/sign`, body).then((r) => r.data),
  getDiagnoses: (encounterId: string) =>
    api.get(`/emr/diagnoses/encounter/${encounterId}`).then((r) => r.data),
  addDiagnosis: (body: Record<string, unknown>) =>
    api.post('/emr/diagnoses', body).then((r) => r.data),
  getMedicationOrders: (encounterId: string) =>
    api.get(`/emr/medication-orders/encounter/${encounterId}`).then((r) => r.data),
  createMedicationOrder: (body: Record<string, unknown>) =>
    api.post('/emr/medication-orders', body).then((r) => r.data),
  holdMedicationOrder: (id: string, heldBy: string, reason?: string) =>
    api.put(`/emr/medication-orders/${id}/hold`, null, { params: { heldBy, ...(reason ? { reason } : {}) } }).then((r) => r.data),
  discontinueMedicationOrder: (id: string, discontinuedBy: string, reason?: string) =>
    api.put(`/emr/medication-orders/${id}/discontinue`, null, { params: { discontinuedBy, ...(reason ? { reason } : {}) } }).then((r) => r.data),
  getMedAdministrations: (orderId: string) =>
    api.get(`/emr/medication-administrations/order/${orderId}`).then((r) => r.data),
  recordMedAdministration: (body: Record<string, unknown>) =>
    api.post('/emr/medication-administrations', body).then((r) => r.data),
};

// ── Billing ────────────────────────────────────────────────────────────────
export const billingApi = {
  getLedger: (from?: string, to?: string) =>
    api.get('/billing/ledger', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data),
  getInvoice: (id: string) =>
    api.get(`/billing/invoices/${id}`).then((r) => r.data),
  generateInvoice: (body: Record<string, unknown>) =>
    api.post('/billing/invoices', body).then((r) => r.data),
  getEncounterCharges: (encounterId: string) =>
    api.get(`/billing/charges/encounter/${encounterId}`).then((r) => r.data),
  postCharge: (body: Record<string, unknown>) =>
    api.post('/billing/charges', body).then((r) => r.data),
  collectPayment: (body: Record<string, unknown>) =>
    api.post('/billing/payments', body).then((r) => r.data),
};

// ── Insurance & Ayushman Coverage (MVP) ────────────────────────────────────
export const insuranceApi = {
  listPatientCoverages: (patientId: string) =>
    api.get(`/insurance/patients/${encodeURIComponent(patientId)}/coverages`).then((r) => r.data),
  createCoverage: (patientId: string, body: Record<string, unknown>) =>
    api.post(`/insurance/patients/${encodeURIComponent(patientId)}/coverages`, body).then((r) => r.data),
  updateCoverage: (coverageId: number, body: Record<string, unknown>) =>
    api.put(`/insurance/coverages/${coverageId}`, body).then((r) => r.data),
  verifyCoverage: (coverageId: number, body: { status?: string; verificationNote: string }) =>
    api.post(`/insurance/coverages/${coverageId}/verify`, body).then((r) => r.data),
  revealCoverage: (coverageId: number) =>
    api.post(`/insurance/coverages/${coverageId}/reveal`, {}).then((r) => r.data),
  listPatientClaims: (patientId: string) =>
    api.get(`/insurance/patients/${encodeURIComponent(patientId)}/claims`).then((r) => r.data),
  listClaims: (params?: { status?: string; patientId?: string }) =>
    api.get('/insurance/claims', { params }).then((r) => r.data),
  getClaim: (id: string) =>
    api.get(`/insurance/claims/${encodeURIComponent(id)}`).then((r) => r.data),
  createClaim: (body: Record<string, unknown>) =>
    api.post('/insurance/claims', body).then((r) => r.data),
  transitionClaim: (id: string, body: Record<string, unknown>) =>
    api.post(`/insurance/claims/${encodeURIComponent(id)}/transition`, body).then((r) => r.data),
  settleClaim: (id: string, body: Record<string, unknown>) =>
    api.post(`/insurance/claims/${encodeURIComponent(id)}/settle`, body).then((r) => r.data),
  rejectClaim: (id: string, body: { rejectionReason: string; notes?: string }) =>
    api.post(`/insurance/claims/${encodeURIComponent(id)}/reject`, body).then((r) => r.data),
  getInvoiceSplit: (invoiceId: string) =>
    api.get(`/insurance/invoices/${encodeURIComponent(invoiceId)}/split`).then((r) => r.data),
};

// ── Reports ────────────────────────────────────────────────────────────────
export const reportApi = {
  bedOccupancy: (params?: { report_date?: string; branch_id?: number }) =>
    api.get('/reports/bed-occupancy', { params }).then((r) => r.data),
  revenueSummary: (params?: { from_date?: string; to_date?: string; branch_id?: number }) =>
    api.get('/reports/revenue-summary', { params: { ...params, format: 'json' } }).then((r) => r.data),
  exportRevenue: async (format: 'pdf' | 'excel', params?: { from_date?: string; to_date?: string; branch_id?: number }) => {
    const res = await api.get('/reports/revenue-summary', {
      params: { ...params, format },
      responseType: 'blob',
    });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'pdf' ? 'revenue_summary.pdf' : 'revenue_summary.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  },
  opdStatistics: (params?: { from_date?: string; to_date?: string }) =>
    api.get('/reports/opd-statistics', { params }).then((r) => r.data),
  pharmacyStockAlert: () =>
    api.get('/reports/pharmacy-stock-alert').then((r) => r.data),
};

// ── IPD ────────────────────────────────────────────────────────────────────
export const ipdApi = {
  getBedBoard: () =>
    api.get('/ipd/beds/board').then((r) => r.data),
  getAvailableBeds: (params?: { wardId?: string; bedType?: string }) =>
    api.get('/ipd/beds/available', { params }).then((r) => r.data),
  getAdmission: (id: string) =>
    api.get(`/ipd/admissions/${id}`).then((r) => r.data),
  admitPatient: (body: Record<string, unknown>) =>
    api.post('/ipd/admissions', body).then((r) => r.data),
  transferBed: (admissionId: string, body: Record<string, unknown>) =>
    api.put(`/ipd/admissions/${admissionId}/transfer`, body).then((r) => r.data),
  dischargePatient: (admissionId: string, body: Record<string, unknown>) =>
    api.put(`/ipd/admissions/${admissionId}/discharge`, body).then((r) => r.data),
  reserveBed: (bedId: string, body: Record<string, unknown>) =>
    api.post(`/ipd/beds/${bedId}/reserve`, body).then((r) => r.data),
  releaseBed: (bedId: string, body: Record<string, unknown>) =>
    api.post(`/ipd/beds/${bedId}/release`, body).then((r) => r.data),
  listTheatres: () =>
    api.get('/ipd/theatres').then((r) => r.data),
};

// ── Pharmacy ───────────────────────────────────────────────────────────────
export const pharmacyApi = {
  listDrugs: (q?: string, page = 0, size = 20) =>
    api.get('/pharmacy/drugs', { params: { ...(q ? { q } : {}), page, size } }).then((r) => r.data),
  createDrug: (body: Record<string, unknown>) =>
    api.post('/pharmacy/drugs', body).then((r) => r.data),
  listLocations: () =>
    api.get('/pharmacy/stock/locations').then((r) => r.data),
  createLocation: (body: Record<string, unknown>) =>
    api.post('/pharmacy/stock/locations', body).then((r) => r.data),
  listStock: (locationId?: number, page = 0, size = 20) =>
    api.get('/pharmacy/stock', { params: { ...(locationId ? { locationId } : {}), page, size } }).then((r) => r.data),
  receiveStock: (body: Record<string, unknown>) =>
    api.post('/pharmacy/stock/receive', body).then((r) => r.data),
  getDispenseQueue: (page = 0, size = 20) =>
    api.get('/pharmacy/dispense/queue', { params: { page, size } }).then((r) => r.data),
  dispense: (body: Record<string, unknown>) =>
    api.post('/pharmacy/dispense', body).then((r) => r.data),
  getAlerts: () =>
    api.get('/pharmacy/alerts').then((r) => r.data),
};

// ── Lab LIMS ───────────────────────────────────────────────────────────────
export const labApi = {
  getWorklist: (department?: string) =>
    api.get('/lab/worklist', { params: department ? { department } : undefined }).then((r) => r.data),
  getOrder: (id: number) =>
    api.get(`/lab/orders/${id}`).then((r) => r.data),
  getByBarcode: (barcode: string) =>
    api.get(`/lab/orders/barcode/${encodeURIComponent(barcode)}`).then((r) => r.data),
  createOrder: (body: Record<string, unknown>) =>
    api.post('/lab/orders', body).then((r) => r.data),
  collectSample: (id: number, body: Record<string, unknown>) =>
    api.put(`/lab/orders/${id}/collect`, body).then((r) => r.data),
  enterResults: (orderId: number, body: Record<string, unknown>) =>
    api.post(`/lab/orders/${orderId}/results`, body).then((r) => r.data),
  verifyResult: (resultId: number, body: Record<string, unknown>) =>
    api.put(`/lab/results/${resultId}/verify`, body).then((r) => r.data),
  approveResult: (resultId: number, body: Record<string, unknown>) =>
    api.put(`/lab/results/${resultId}/approve`, body).then((r) => r.data),
  releaseResult: (resultId: number, releasedBy?: number) =>
    api.put(`/lab/results/${resultId}/release`, null, { params: releasedBy ? { releasedBy } : undefined }).then((r) => r.data),
  cancelOrder: (id: number, cancelledBy?: number, reason?: string) =>
    api.put(`/lab/orders/${id}/cancel`, null, { params: { ...(cancelledBy ? { cancelledBy } : {}), ...(reason ? { reason } : {}) } }).then((r) => r.data),
};

// ── Radiology RIS ──────────────────────────────────────────────────────────
export const radiologyApi = {
  listOrders: (status = 'ORDERED') =>
    api.get('/radiology/orders', { params: { status } }).then((r) => r.data),
  getOrder: (id: number) =>
    api.get(`/radiology/orders/${id}`).then((r) => r.data),
  orderScan: (body: Record<string, unknown>) =>
    api.post('/radiology/orders', body).then((r) => r.data),
  scheduleScan: (id: number, body: Record<string, unknown>) =>
    api.put(`/radiology/orders/${id}/schedule`, body).then((r) => r.data),
  safetyCheck: (id: number, body: Record<string, unknown>) =>
    api.put(`/radiology/orders/${id}/safety-check`, body).then((r) => r.data),
  acquireImages: (id: number) =>
    api.put(`/radiology/orders/${id}/acquire`).then((r) => r.data),
  cancelOrder: (id: number) =>
    api.put(`/radiology/orders/${id}/cancel`).then((r) => r.data),
  createReport: (orderId: number, body: Record<string, unknown>) =>
    api.post(`/radiology/reports/order/${orderId}`, body).then((r) => r.data),
  signReport: (reportId: number, signedBy: number) =>
    api.put(`/radiology/reports/${reportId}/sign`, null, { params: { signedBy } }).then((r) => r.data),
  releaseReport: (reportId: number) =>
    api.put(`/radiology/reports/${reportId}/release`).then((r) => r.data),
  getCurrentReport: (orderId: number) =>
    api.get(`/radiology/reports/order/${orderId}/current`).then((r) => r.data),
};

// ── Inventory & Support ────────────────────────────────────────────────────
export const inventoryApi = {
  listVendors: () =>
    api.get('/inventory/procurement/vendors').then((r) => r.data),
  listPurchaseRequests: () =>
    api.get('/inventory/procurement/purchase-requests').then((r) => r.data),
  listPurchaseOrders: () =>
    api.get('/inventory/procurement/purchase-orders').then((r) => r.data),
  listBiomedicalAssets: (branchId: number) =>
    api.get('/inventory/biomedical-assets', { params: { branchId } }).then((r) => r.data),
  registerBiomedicalAsset: (body: Record<string, unknown>) =>
    api.post('/inventory/biomedical-assets', body).then((r) => r.data),
};

// ── HR & Payroll ───────────────────────────────────────────────────────────
export const hrApi = {
  listStaff: (activeOnly = false) =>
    api.get('/hr/staff', { params: { activeOnly } }).then((r) => r.data),
  onboardStaff: (body: Record<string, unknown>) =>
    api.post('/hr/staff', body).then((r) => r.data),
  listPayrollRuns: () =>
    api.get('/hr/payroll/runs').then((r) => r.data),
  listAttendanceSummary: (date?: string) =>
    api.get('/hr/attendance/summary', { params: date ? { date } : undefined }).then((r) => r.data),
  listAttendanceLogs: (date?: string, staffId?: number) =>
    api.get('/hr/attendance/logs', {
      params: { ...(date ? { date } : {}), ...(staffId ? { staffId } : {}) },
    }).then((r) => r.data),
  listBiometrics: (staffId?: number) =>
    api.get('/hr/attendance/templates', { params: staffId ? { staffId } : undefined }).then((r) => r.data),
  enrollBiometric: (body: Record<string, unknown>) =>
    api.post('/hr/attendance/enroll', body).then((r) => r.data),
  revokeBiometric: (id: number) =>
    api.delete(`/hr/attendance/templates/${id}`),
  recordFingerprintPunch: (body: Record<string, unknown>) =>
    api.post('/hr/attendance/punch', body).then((r) => r.data),
};

// ── AI Clinical Assistant ──────────────────────────────────────────────────
export const aiApi = {
  checkDrugInteractions: (medications: string[]) =>
    api.post('/ai/drug-interactions', { medications }).then((r) => r.data),
  draftDischargeSummary: (body: Record<string, unknown>) =>
    api.post('/ai/discharge-summary', body).then((r) => r.data),
};

// ── Staff Test Appointments & Checkups ─────────────────────────────────────
export const testBookingsApi = {
  getCatalog: () =>
    api.get('/test-bookings/catalog').then((r) => r.data),
  list: (params: { source: 'DIRECT' | 'DOCTOR_REFERRAL'; date?: string; department?: string }) =>
    api.get('/test-bookings', {
      params: {
        source: params.source,
        ...(params.date ? { date: params.date } : {}),
        ...(params.department ? { department: params.department } : {}),
      },
    }).then((r) => r.data),
  createWalkIn: (body: { uhid?: string; patientId?: string; catalogId: number; bookingDate: string; notes?: string }) =>
    api.post('/test-bookings', body).then((r) => r.data),
  checkIn: (id: number) =>
    api.post(`/test-bookings/${id}/check-in`).then((r) => r.data),
  start: (id: number) =>
    api.post(`/test-bookings/${id}/start`).then((r) => r.data),
  complete: (id: number) =>
    api.post(`/test-bookings/${id}/complete`).then((r) => r.data),
  cancel: (id: number) =>
    api.post(`/test-bookings/${id}/cancel`).then((r) => r.data),
  linkPatient: (id: number, body: { patientId?: string; uhid?: string }) =>
    api.post(`/test-bookings/${id}/link-patient`, body).then((r) => r.data),
};

// ── Public Self-Registration & Appointment Booking (no JWT) ────────────────
const publicClient = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

attachColdStartHandlers(publicClient);

publicClient.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const qs = new URLSearchParams(window.location.search);
    const hospital = getHospitalSlug(window.location.pathname, window.location.search);
    const tenantId = qs.get('tenantId')?.trim();
    if (hospital || tenantId) {
      const nextParams = { ...(config.params || {}) } as Record<string, unknown>;
      if (hospital && !nextParams.hospital) nextParams.hospital = hospital;
      if (tenantId && !nextParams.tenantId) nextParams.tenantId = tenantId;
      config.params = nextParams;
    }
  }
  return config;
});

export const publicApi = {
  getHospital: (opts?: SilentOption) =>
    publicClient.get('/public/hospital', { _silentWakeup: opts?.silentWakeup } as RetryConfig).then((r) => r.data),
  getDepartments: (branchId?: number, opts?: SilentOption) =>
    publicClient
      .get('/public/departments', {
        params: branchId ? { branchId } : undefined,
        _silentWakeup: opts?.silentWakeup,
      } as RetryConfig)
      .then((r) => r.data),
  getDoctors: (params?: { branchId?: number; departmentId?: number; q?: string }, opts?: SilentOption) =>
    publicClient
      .get('/public/doctors', { params, _silentWakeup: opts?.silentWakeup } as RetryConfig)
      .then((r) => r.data),
  getDoctor: (id: number, opts?: SilentOption) =>
    publicClient.get(`/public/doctors/${id}`, { _silentWakeup: opts?.silentWakeup } as RetryConfig).then((r) => r.data),
  getCatalog: (tenantId = 1, branchId = 1) =>
    publicClient.get('/public/catalog', { params: { tenantId, branchId } }).then((r) => r.data),
  getSlots: (doctorId: number, date: string, tenantId = 1) =>
    publicClient.get('/public/slots', { params: { doctorId, date, tenantId } }).then((r) => r.data),
  bookAppointment: (body: Record<string, unknown>) =>
    publicClient.post('/public/appointments/book', body).then((r) => r.data),
  getDoctorQueueStatus: (doctorId: number) =>
    publicClient.get(`/public/queue/doctors/${doctorId}/status`).then((r) => r.data),
  getDoctorDisplay: (doctorId: number) =>
    publicClient.get(`/public/queue/display/${doctorId}`).then((r) => r.data),
  issueToken: (body: Record<string, unknown>) =>
    publicClient.post('/public/queue/tokens', body).then((r) => r.data),
  trackTokens: (body: { uhid: string; phoneLast4: string; website?: string }) =>
    publicClient.post('/public/queue/track', body).then((r) => r.data),
  cancelToken: (body: { tokenId: number; uhid: string; phoneLast4: string; website?: string }) =>
    publicClient.post('/public/queue/cancel', body).then((r) => r.data),
  getPublicTestCatalog: (slug: string) =>
    publicClient.get(`/public/h/${encodeURIComponent(slug)}/tests/catalog`).then((r) => r.data),
  requestGuestTestOtp: (slug: string, body: { name: string; phone: string; website?: string }) =>
    publicClient.post(`/public/h/${encodeURIComponent(slug)}/tests/guest/otp`, body).then((r) => r.data),
  bookGuestTest: (
    slug: string,
    body: {
      name: string;
      phone: string;
      otp: string;
      catalogId: number;
      bookingDate: string;
      uhid?: string;
      notes?: string;
      website?: string;
    },
  ) => publicClient.post(`/public/h/${encodeURIComponent(slug)}/tests/guest/book`, body).then((r) => r.data),
  trackGuestTest: (slug: string, params: { ref?: string; token?: number; phone: string; date?: string }) =>
    publicClient.get(`/public/h/${encodeURIComponent(slug)}/tests/guest/track`, { params }).then((r) => r.data),
  getAmbulanceOptions: (slug?: string) =>
    publicClient.get(slug ? `/public/h/${encodeURIComponent(slug)}/ambulance/options` : '/public/ambulance/options').then((r) => r.data),
  bookAmbulance: (slug: string | undefined, body: Record<string, unknown>) =>
    publicClient.post(slug ? `/public/h/${encodeURIComponent(slug)}/ambulance/book` : '/public/ambulance/book', body).then((r) => r.data),
  trackAmbulance: (slug: string | undefined, params: { ref: string; phone: string }) =>
    publicClient.get(slug ? `/public/h/${encodeURIComponent(slug)}/ambulance/track` : '/public/ambulance/track', { params }).then((r) => r.data),
};

// ── Ambulance Dispatch & Driver Console ────────────────────────────────────
export const ambulanceApi = {
  getFleet: () => api.get('/ambulance/fleet').then((r) => r.data),
  createVehicle: (body: Record<string, unknown>) => api.post('/ambulance/fleet', body).then((r) => r.data),
  updateVehicleStatus: (id: number, status: string) =>
    api.patch(`/ambulance/fleet/${id}/status`, { status }).then((r) => r.data),
  listTrips: (status?: string) =>
    api.get('/ambulance/driver/trips', { params: status ? { status } : undefined }).then((r) => r.data),
  acceptTrip: (id: number, body: { ambulanceId?: number; contactPhone?: string; currentLat?: number; currentLng?: number }) =>
    api.post(`/ambulance/driver/trips/${id}/accept`, body).then((r) => r.data),
  updateLocation: (id: number, lat: number, lng: number) =>
    api.post(`/ambulance/driver/trips/${id}/location`, { lat, lng }).then((r) => r.data),
  updateTripStatus: (id: number, status: string) =>
    api.post(`/ambulance/driver/trips/${id}/status`, { status }).then((r) => r.data),
};

// ── Read-Only Patient Portal (OTP session scoped strictly by hospital slug) ─
const PATIENT_TOKEN_PREFIX = 'zaqsa_patient_token_v1:';

export function getPatientToken(slug: string): string | null {
  if (typeof window === 'undefined' || !slug) return null;
  return window.sessionStorage.getItem(`${PATIENT_TOKEN_PREFIX}${slug}`);
}

export function setPatientToken(slug: string, token: string): void {
  if (typeof window === 'undefined' || !slug) return;
  window.sessionStorage.setItem(`${PATIENT_TOKEN_PREFIX}${slug}`, token);
}

export function clearPatientToken(slug: string): void {
  if (typeof window === 'undefined' || !slug) return;
  window.sessionStorage.removeItem(`${PATIENT_TOKEN_PREFIX}${slug}`);
}

const patientClient = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

attachColdStartHandlers(patientClient);

patientClient.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error?.response?.status;
    if (status === 401 || status === 403) {
      const slug =
        (error?.config?.headers?.['X-Hospital-Slug'] as string | undefined) ||
        (typeof window !== 'undefined' ? getHospitalSlug(window.location.pathname, window.location.search) : null);
      if (slug) {
        clearPatientToken(slug);
        if (typeof window !== 'undefined') {
          const loginUrl = `/h/${encodeURIComponent(slug)}/patient/login`;
          if (window.location.pathname !== loginUrl) {
            window.location.href = loginUrl;
          }
        }
      }
    }
    return Promise.reject(error);
  },
);

function patientHeaders(slug: string) {
  const token = getPatientToken(slug);
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'X-Hospital-Slug': slug,
  };
}

export const patientPortalApi = {
  requestOtp: (slug: string, body: { uhid: string; phone: string }) =>
    publicClient.post(`/public/h/${encodeURIComponent(slug)}/patient/otp/request`, body).then((r) => r.data),
  verifyOtp: (slug: string, body: { uhid: string; phone: string; otp: string }) =>
    publicClient.post(`/public/h/${encodeURIComponent(slug)}/patient/otp/verify`, body).then((r) => r.data),
  getProfile: (slug: string) =>
    patientClient.get('/patient/profile', { headers: patientHeaders(slug) }).then((r) => r.data),
  getQueue: (slug: string) =>
    patientClient.get('/patient/queue', { headers: patientHeaders(slug) }).then((r) => r.data),
  getAppointments: (slug: string) =>
    patientClient.get('/patient/appointments', { headers: patientHeaders(slug) }).then((r) => r.data),
  getReports: (slug: string) =>
    patientClient.get('/patient/reports', { headers: patientHeaders(slug) }).then((r) => r.data),
  getLabReport: (slug: string, id: number) =>
    patientClient.get(`/patient/reports/lab/${id}`, { headers: patientHeaders(slug) }).then((r) => r.data),
  getRadiologyReport: (slug: string, id: number) =>
    patientClient.get(`/patient/reports/radiology/${id}`, { headers: patientHeaders(slug) }).then((r) => r.data),
  getPrescriptions: (slug: string) =>
    patientClient.get('/patient/prescriptions', { headers: patientHeaders(slug) }).then((r) => r.data),
  getVisits: (slug: string) =>
    patientClient.get('/patient/visits', { headers: patientHeaders(slug) }).then((r) => r.data),
  getVisit: (slug: string, id: string) =>
    patientClient.get(`/patient/visits/${encodeURIComponent(id)}`, { headers: patientHeaders(slug) }).then((r) => r.data),
  getBills: (slug: string) =>
    patientClient.get('/patient/bills', { headers: patientHeaders(slug) }).then((r) => r.data),
  getBill: (slug: string, id: string) =>
    patientClient.get(`/patient/bills/${encodeURIComponent(id)}`, { headers: patientHeaders(slug) }).then((r) => r.data),
  getTestCatalog: (slug: string) =>
    patientClient.get('/patient/tests/catalog', { headers: patientHeaders(slug) }).then((r) => r.data),
  getTestBookings: (slug: string) =>
    patientClient.get('/patient/tests/bookings', { headers: patientHeaders(slug) }).then((r) => r.data),
  bookTest: (slug: string, body: { catalogId: number; bookingDate: string; notes?: string }) =>
    patientClient.post('/patient/tests/bookings', body, { headers: patientHeaders(slug) }).then((r) => r.data),
  cancelTestBooking: (slug: string, id: number) =>
    patientClient.post(`/patient/tests/bookings/${id}/cancel`, {}, { headers: patientHeaders(slug) }).then((r) => r.data),
  getInsurance: (slug: string) =>
    patientClient.get('/patient/insurance', { headers: patientHeaders(slug) }).then((r) => r.data),
  submitInsurance: (slug: string, body: Record<string, unknown>) =>
    patientClient.post('/patient/insurance', body, { headers: patientHeaders(slug) }).then((r) => r.data),
};
