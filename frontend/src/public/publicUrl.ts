import React from 'react';
import {
  Activity,
  Baby,
  Bone,
  Brain,
  Building2,
  Droplets,
  Ear,
  Eye,
  HeartPulse,
  ShieldPlus,
  Sparkles,
  Stethoscope,
  Wind,
} from 'lucide-react';

export function getHospitalSlugFromPath(pathname?: string): string | null {
  if (typeof window === 'undefined' && !pathname) return null;
  const rawPath = pathname ?? window.location.pathname;
  const match = rawPath.match(/^\/h\/([^/]+)(?:\/|$)/i);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return match[1].trim() || null;
  }
}

export function getHospitalSlugFromSearch(search?: string): string | null {
  if (typeof window === 'undefined' && !search) return null;
  const rawSearch = search ?? window.location.search;
  const params = new URLSearchParams(rawSearch);
  const slug = params.get('hospital')?.trim();
  return slug ? slug : null;
}

export function getHospitalSlug(pathname?: string, search?: string): string | null {
  return getHospitalSlugFromPath(pathname) ?? getHospitalSlugFromSearch(search);
}

export function withHospitalParam(to: string, slug?: string | null, pathname?: string): string {
  if (!to.startsWith('/')) return to;
  const currentPath = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  const pathSlug = getHospitalSlugFromPath(currentPath);
  const effectiveSlug = slug === undefined ? getHospitalSlug(currentPath) : slug;
  if (!effectiveSlug) return to;

  if (pathSlug) {
    if (to.startsWith('/h/')) return to;
    const suffix = to === '/' ? '' : to;
    return `/h/${encodeURIComponent(pathSlug)}${suffix}`;
  }

  const [pathAndQuery, hash = ''] = to.split('#');
  const [targetPath, existingQuery = ''] = pathAndQuery.split('?');
  const params = new URLSearchParams(existingQuery);
  if (!params.has('hospital')) {
    params.set('hospital', effectiveSlug);
  }
  const qs = params.toString();
  return `${targetPath}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`;
}

export function getPatientLoginPath(slug?: string | null): string {
  const safeSlug = (slug || 'aarogya-demo').trim();
  return `/h/${encodeURIComponent(safeSlug)}/patient/login`;
}

export function renderDepartmentIcon(iconKey?: string | null, size = 17): React.ReactNode {
  const key = (iconKey || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const props = { size, strokeWidth: 1.8 };
  switch (key) {
    case 'heartpulse':
    case 'heart':
      return React.createElement(HeartPulse, props);
    case 'bone':
      return React.createElement(Bone, props);
    case 'stethoscope':
      return React.createElement(Stethoscope, props);
    case 'brain':
      return React.createElement(Brain, props);
    case 'baby':
      return React.createElement(Baby, props);
    case 'wind':
      return React.createElement(Wind, props);
    case 'droplets':
    case 'droplet':
      return React.createElement(Droplets, props);
    case 'sparkles':
      return React.createElement(Sparkles, props);
    case 'activity':
      return React.createElement(Activity, props);
    case 'shieldplus':
      return React.createElement(ShieldPlus, props);
    case 'ear':
      return React.createElement(Ear, props);
    case 'eye':
      return React.createElement(Eye, props);
    case 'building2':
      return React.createElement(Building2, props);
    default:
      return React.createElement(HeartPulse, props);
  }
}
