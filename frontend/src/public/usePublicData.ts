import { useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { publicApi } from '../lib/api';
import { getHospitalSlug, withHospitalParam } from './publicUrl';
import {
  DEFAULT_AAROGYA_DEPARTMENTS,
  DEFAULT_AAROGYA_DOCTORS,
  DEFAULT_AAROGYA_HOSPITAL,
} from './defaultAarogyaSnapshot';

export interface PublicHospitalInfo {
  name: string;
  slug: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  queueMode?: boolean;
  queueOpeningMinutesBefore?: number;
  timezone?: string;
  isDemo?: boolean;
  demoIgnoreSessionHours?: boolean;
  tagline?: string | null;
  aboutText?: string | null;
  heroHeadline?: string | null;
  heroSubline?: string | null;
  heroImageUrl?: string | null;
  campusImageUrl?: string | null;
  logoUrl?: string | null;
  establishedYear?: number | null;
  facilities?: string[];
  emergencyPhone?: string | null;
  bookingPhone?: string | null;
  admissionPhone?: string | null;
}

export type PublicQueueSessionState = 'NOT_STARTED' | 'RUNNING' | 'PAUSED' | 'CLOSED';
export type PublicQueueTokenState = 'WAITING' | 'IN_CONSULTATION' | 'SKIPPED' | 'COMPLETED' | 'CANCELLED';

export interface PublicTimingEntry {
  id: number;
  departmentId: number | null;
  branchId: string | null;
  weekday: number;
  startTime: string;
  endTime: string;
  label: string | null;
  maxTokens: number | null;
  avgMinutes: number;
  active: boolean;
}

export interface PublicSessionStatus {
  id: number;
  timingId: number;
  label: string | null;
  startTime: string;
  endTime: string;
  maxTokens: number | null;
  status: PublicQueueSessionState;
  estimatedAvgMinutes: number;
  nowInChamberToken: string | null;
  nextToken: string | null;
  getReadyToken: string | null;
  waitingCount: number;
  completedCount: number;
  sessionEndedWithWaitingCount: number;
  canIssueToken: boolean;
  issueBlockedReason: string | null;
}

export interface PublicDoctorQueueStatusResponse {
  doctor: PublicDoctor;
  openingMinutesBefore: number;
  doctorId: number;
  date: string;
  timezone: string;
  weeklyTimings: PublicTimingEntry[];
  sessions: PublicSessionStatus[];
}

export interface PublicDisplayResponse {
  hospital: {
    name: string;
    slug: string | null;
  };
  doctor: {
    id: number;
    fullName: string;
    departmentName: string | null;
    branchName: string | null;
    designation: string | null;
  };
  date: string;
  timezone: string;
  sessions: PublicSessionStatus[];
}

export interface PublicIssuedTokenReceipt {
  isNewPatient: boolean;
  patient: {
    uhid: string;
    firstName: string;
  };
  token: {
    id: number;
    formattedToken: string;
    tokenNumber: number;
    doctorId: number;
    doctorName: string;
    departmentName?: string | null;
    branchName?: string | null;
    sessionId: number;
    sessionLabel?: string | null;
    sessionStartTime?: string | null;
    sessionEndTime?: string | null;
    queueDate: string;
    status: PublicQueueTokenState;
  };
}

export interface PublicTrackedToken {
  tokenId: number;
  tokenNumber: number;
  formattedToken: string;
  doctorId: number;
  doctorName: string;
  departmentId: number | null;
  departmentName?: string | null;
  branchName?: string | null;
  sessionId: number;
  sessionLabel: string | null;
  sessionStartTime: string | null;
  sessionEndTime: string | null;
  queueDate: string;
  status: PublicQueueTokenState;
  sessionStatus: PublicQueueSessionState | null;
  nowInChamberToken: string | null;
  nextToken: string | null;
  getReadyToken: string | null;
  patientsAhead: number;
  estimatedWaitMinutes: number;
  estimatedAvgMinutes: number;
  canCancel: boolean;
}

export interface PublicTrackResponse {
  uhid: string;
  timezone: string;
  tokens: PublicTrackedToken[];
}

export interface PublicBranch {
  id: number;
  name: string;
  code: string;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  area?: string | null;
  imageUrl?: string | null;
  bedCapacity: number | null;
}

export interface PublicHospitalStats {
  totalBeds: number | null;
  branchCount: number | null;
  departmentCount: number | null;
  doctorCount: number | null;
}

export interface PublicHospitalResponse {
  hospital: PublicHospitalInfo;
  branches: PublicBranch[];
  stats: PublicHospitalStats;
}

export interface PublicDepartment {
  id: number;
  branchId: number;
  branchName: string | null;
  name: string;
  code: string;
  type: string;
  summary?: string | null;
  description?: string | null;
  iconKey?: string | null;
  doctorCount?: number;
}

export interface PublicDoctor {
  id: number;
  fullName: string;
  branchId: number | null;
  branchName: string | null;
  departmentId: number;
  departmentName: string | null;
  departmentCode: string | null;
  departmentType: string | null;
  designation: string | null;
  specialization: string | null;
  qualification: string | null;
  experienceYears?: number | null;
  clinicalFocus?: string | null;
  languagesSpoken?: string | null;
  photoUrl?: string | null;
  branch?: PublicBranch | null;
}

export interface PublicSlot {
  id: number;
  doctorId: number;
  departmentId: number;
  slotDate: string;
  startTime: string;
  endTime: string;
  availableCapacity: number;
  maxCapacity: number;
  slotType: string;
}

export function useHospitalSlug(): string | null {
  const location = useLocation();
  return getHospitalSlug(location.pathname, location.search);
}

function useTenantScope(): { slug: string; tenantId: string; isDefaultAarogya: boolean } {
  const location = useLocation();
  const explicitSlug = getHospitalSlug(location.pathname, location.search);
  const slug = explicitSlug ?? 'default';
  const rawTenantId = new URLSearchParams(location.search).get('tenantId')?.trim() || '';
  const isDefaultAarogya =
    (slug === 'default' || slug === 'aarogya-demo') &&
    (!rawTenantId || rawTenantId === '30002');
  return { slug, tenantId: rawTenantId || 'default', isDefaultAarogya };
}

function cacheKey(scope: { slug: string; tenantId: string }, resource: string): string {
  return `zaqsa_pub_v1:${scope.slug}:${scope.tenantId}:${resource}`;
}

function readPublicCache<T>(key: string): T | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writePublicCache<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / storage-disabled errors
  }
}

export function usePublicHref(): (to: string) => string {
  const slug = useHospitalSlug();
  return useCallback((to: string) => withHospitalParam(to, slug), [slug]);
}

export function usePublicHospital() {
  const scope = useTenantScope();
  const key = cacheKey(scope, 'hospital');
  const fallback = scope.isDefaultAarogya
    ? readPublicCache<PublicHospitalResponse>(key) ?? DEFAULT_AAROGYA_HOSPITAL
    : readPublicCache<PublicHospitalResponse>(key);

  return useQuery<PublicHospitalResponse>({
    queryKey: ['public-hospital', scope.slug, scope.tenantId],
    queryFn: async () => {
      const data = await publicApi.getHospital({ silentWakeup: Boolean(fallback) });
      writePublicCache(key, data);
      return data;
    },
    placeholderData: fallback,
    retry: (failureCount, err) => ((err as { response?: { status?: number } })?.response?.status === 404 ? false : failureCount < 1),
  });
}

export function usePublicDepartments(branchId?: number) {
  const scope = useTenantScope();
  const allKey = cacheKey(scope, 'departments');
  const cachedAll =
    readPublicCache<PublicDepartment[]>(allKey) ??
    (scope.isDefaultAarogya ? DEFAULT_AAROGYA_DEPARTMENTS : undefined);
  const fallback = cachedAll
    ? branchId
      ? cachedAll.filter((d) => d.branchId === branchId)
      : cachedAll
    : undefined;

  return useQuery<PublicDepartment[]>({
    queryKey: ['public-departments', scope.slug, scope.tenantId, branchId ?? 'all'],
    queryFn: async () => {
      const data: PublicDepartment[] = await publicApi.getDepartments(branchId, {
        silentWakeup: Boolean(fallback),
      });
      if (!branchId) writePublicCache(allKey, data);
      return data;
    },
    placeholderData: fallback,
  });
}

function filterDoctors(
  docs: PublicDoctor[],
  params?: { branchId?: number; departmentId?: number; q?: string },
): PublicDoctor[] {
  const query = params?.q?.trim().toLowerCase();
  return docs.filter((d) => {
    if (params?.branchId && d.branchId !== params.branchId) return false;
    if (params?.departmentId && d.departmentId !== params.departmentId) return false;
    if (query) {
      const haystack = `${d.fullName} ${d.departmentName ?? ''} ${d.specialization ?? ''} ${d.designation ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export function usePublicDoctors(params?: { branchId?: number; departmentId?: number; q?: string }) {
  const scope = useTenantScope();
  const allKey = cacheKey(scope, 'doctors');
  const cachedAll =
    readPublicCache<PublicDoctor[]>(allKey) ??
    (scope.isDefaultAarogya ? DEFAULT_AAROGYA_DOCTORS : undefined);
  const fallback = cachedAll ? filterDoctors(cachedAll, params) : undefined;
  const isUnfiltered = !params?.branchId && !params?.departmentId && !params?.q?.trim();

  return useQuery<PublicDoctor[]>({
    queryKey: ['public-doctors', scope.slug, scope.tenantId, params ?? {}],
    queryFn: async () => {
      const data: PublicDoctor[] = await publicApi.getDoctors(params, {
        silentWakeup: Boolean(fallback),
      });
      if (isUnfiltered) writePublicCache(allKey, data);
      return data;
    },
    placeholderData: fallback,
  });
}

export function usePublicDoctor(id?: number) {
  const scope = useTenantScope();
  const docKey = id ? cacheKey(scope, `doctor:${id}`) : '';
  const allDoctorsKey = cacheKey(scope, 'doctors');
  const listFallback =
    (id &&
      (readPublicCache<PublicDoctor[]>(allDoctorsKey) ??
        (scope.isDefaultAarogya ? DEFAULT_AAROGYA_DOCTORS : undefined))?.find((d) => d.id === id)) ||
    undefined;
  const fallback = docKey ? readPublicCache<PublicDoctor>(docKey) ?? listFallback : undefined;

  return useQuery<PublicDoctor>({
    queryKey: ['public-doctor', scope.slug, scope.tenantId, id],
    queryFn: async () => {
      const data: PublicDoctor = await publicApi.getDoctor(id!, {
        silentWakeup: Boolean(fallback),
      });
      if (docKey) writePublicCache(docKey, data);
      return data;
    },
    enabled: Boolean(id && id > 0),
    placeholderData: fallback,
  });
}

export function usePublicDoctorQueueStatus(doctorId?: number, enabled = true) {
  const slug = useHospitalSlug() ?? 'default';
  return useQuery<PublicDoctorQueueStatusResponse>({
    queryKey: ['public-doctor-queue-status', slug, doctorId],
    queryFn: () => publicApi.getDoctorQueueStatus(doctorId!),
    enabled: Boolean(enabled && doctorId && doctorId > 0),
    refetchInterval: 5000,
  });
}

export function usePublicDoctorDisplay(doctorId?: number) {
  const slug = useHospitalSlug() ?? 'default';
  return useQuery<PublicDisplayResponse>({
    queryKey: ['public-doctor-display', slug, doctorId],
    queryFn: () => publicApi.getDoctorDisplay(doctorId!),
    enabled: Boolean(doctorId && doctorId > 0),
    refetchInterval: 5000,
  });
}
