import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { emrApi, insuranceApi, patientApi } from '../../lib/api';
import {
  PatientCoverageTab,
  type CoverageItem,
  verificationBadgeClass,
  verificationBadgeText,
} from './PatientCoverageTab';
import { useAuth } from '../../contexts/AuthContext';
import { canAccessRoute } from '../../lib/roles';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Camera,
  Download,
  Edit3,
  FileText,
  FileUp,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  formatAllergyStatusLabel,
  formatBytes,
  formatDobOrAge,
  formatPatientName,
} from './types';
import type {
  AllergyRow,
  AllergyStatus,
  ConsentRow,
  DocumentRow,
  EncounterRow,
  PatientRow,
  RegistrationConfig,
} from './types';
import { PatientRegistrationForm } from './PatientRegistrationForm';

type ProfileTab = 'overview' | 'coverage' | 'documents' | 'consents';

interface Props {
  patient: PatientRow;
  canWrite: boolean;
  config?: RegistrationConfig;
  onClose: () => void;
  onUpdated: (msg: string) => void;
}

const CONSENT_TYPES = [
  'GENERAL_TREATMENT',
  'PATIENT_PHOTO',
  'DOCUMENT_STORAGE',
  'SURGICAL_PROCEDURE',
  'ANESTHESIA',
  'DATA_SHARING_ABDM',
  'TELEMEDICINE',
  'RESEARCH',
  'MARKETING',
  'ORGAN_DONATION',
];

const DOCUMENT_TYPES = [
  'ID_PROOF',
  'ABHA_CARD',
  'INSURANCE_CARD',
  'REFERRAL_LETTER',
  'CONSENT_FORM',
  'CLINICAL_RECORD',
  'OTHER',
];

export function PatientProfilePanel({ patient, canWrite, config, onClose, onUpdated }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<ProfileTab>('overview');
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [photoSrc, setPhotoSrc] = useState<string | null>(null);

  const [allergyForm, setAllergyForm] = useState({
    allergenType: 'DRUG',
    allergenName: '',
    severity: 'MODERATE',
    reaction: '',
  });

  const [docForm, setDocForm] = useState({
    documentType: 'ID_PROOF',
    title: '',
    notes: '',
  });
  const [docFile, setDocFile] = useState<File | null>(null);

  const [consentForm, setConsentForm] = useState({
    consentType: 'GENERAL_TREATMENT',
    purpose: 'General clinical care & diagnostics',
    policyVersion: '2026.1',
    signedBy: '',
    witnessName: '',
  });
  const [photoUploadFile, setPhotoUploadFile] = useState<File | null>(null);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;
    if (!patient.photoUrl) {
      setPhotoSrc(null);
      return;
    }
    patientApi
      .downloadPhotoBlob(patient.id)
      .then((blob) => {
        if (cancelled) return;
        activeUrl = URL.createObjectURL(blob);
        setPhotoSrc(activeUrl);
      })
      .catch(() => {
        if (!cancelled) setPhotoSrc(null);
      });
    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [patient.id, patient.photoUrl]);

  const { data: allergies = [] } = useQuery<AllergyRow[]>({
    queryKey: ['patient-allergies', patient.id],
    queryFn: () => patientApi.getAllergies(patient.id),
  });

  const { data: consents = [] } = useQuery<ConsentRow[]>({
    queryKey: ['patient-consents', patient.id],
    queryFn: () => patientApi.getConsents(patient.id),
  });

  const { data: coverages = [] } = useQuery<CoverageItem[]>({
    queryKey: ['patient-coverages', patient.id],
    queryFn: () => insuranceApi.listPatientCoverages(patient.id),
    retry: false,
  });

  const { data: documents = [] } = useQuery<DocumentRow[]>({
    queryKey: ['patient-documents', patient.id],
    queryFn: () => patientApi.listDocuments(patient.id),
  });

  const { data: encounters = [] } = useQuery<EncounterRow[]>({
    queryKey: ['patient-encounters', patient.id],
    queryFn: () => emrApi.getPatientEncounters(patient.id),
    retry: false,
  });

  const refreshPatient = (msg: string) => {
    setErr('');
    setInfo(msg);
    qc.invalidateQueries({ queryKey: ['patient-detail', patient.id] });
    qc.invalidateQueries({ queryKey: ['patients-search'] });
    qc.invalidateQueries({ queryKey: ['dashboard-patients'] });
    onUpdated(msg);
  };

  const addAllergyMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return patientApi.addAllergy(patient.id, {
        allergenType: allergyForm.allergenType,
        allergenName: allergyForm.allergenName.trim(),
        severity: allergyForm.severity,
        reaction: allergyForm.reaction.trim() || undefined,
      });
    },
    onSuccess: () => {
      setAllergyForm({ allergenType: 'DRUG', allergenName: '', severity: 'MODERATE', reaction: '' });
      qc.invalidateQueries({ queryKey: ['patient-allergies', patient.id] });
      refreshPatient('Recorded patient allergy.');
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? 'Failed to add allergy');
    },
  });

  const allergyStatusMut = useMutation({
    mutationFn: (status: AllergyStatus) => patientApi.updateAllergyStatus(patient.id, status),
    onSuccess: (_, status) => {
      refreshPatient(`Updated allergy baseline status to ${formatAllergyStatusLabel(status)}.`);
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? 'Failed to update allergy status');
    },
  });

  const verifyBgMut = useMutation({
    mutationFn: (verified: boolean) =>
      patientApi.verifyBloodGroup(patient.id, {
        bloodGroup: patient.bloodGroup,
        verified,
        verifiedBy: user?.fullName || user?.username || 'Clinician',
      }),
    onSuccess: (updated: PatientRow) => {
      refreshPatient(
        updated.bloodGroupVerified
          ? `Blood group ${updated.bloodGroup} clinically verified.`
          : 'Blood group verification cleared.',
      );
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? 'Blood group update failed');
    },
  });

  const uploadDocMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      if (!docFile) throw new Error('Select a file to upload.');
      const fd = new FormData();
      fd.append('file', docFile);
      fd.append('documentType', docForm.documentType);
      if (docForm.title.trim()) fd.append('title', docForm.title.trim());
      if (docForm.notes.trim()) fd.append('notes', docForm.notes.trim());
      if (user?.username) fd.append('uploadedBy', user.username);
      return patientApi.uploadDocument(patient.id, fd);
    },
    onSuccess: () => {
      setDocForm({ documentType: 'ID_PROOF', title: '', notes: '' });
      setDocFile(null);
      qc.invalidateQueries({ queryKey: ['patient-documents', patient.id] });
      refreshPatient('Uploaded patient document.');
    },
    onError: (e: unknown) => {
      const ex = e as { message?: string; response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? ex?.message ?? 'Document upload failed');
    },
  });

  const deleteDocMut = useMutation({
    mutationFn: (docId: string) => patientApi.deleteDocument(patient.id, docId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['patient-documents', patient.id] });
      refreshPatient('Removed patient document.');
    },
    onError: () => setErr('Failed to remove document'),
  });

  const addConsentMut = useMutation({
    mutationFn: (e: React.FormEvent) => {
      e.preventDefault();
      return patientApi.addConsent(patient.id, {
        consentType: consentForm.consentType,
        status: 'GRANTED',
        purpose: consentForm.purpose.trim() || undefined,
        policyVersion: consentForm.policyVersion.trim() || '2026.1',
        signedBy: consentForm.signedBy.trim() || formatPatientName(patient),
        witnessName: consentForm.witnessName.trim() || user?.fullName || undefined,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['patient-consents', patient.id] });
      refreshPatient('Recorded purpose-specific consent.');
    },
    onError: (e: unknown) => {
      const ex = e as { response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? 'Failed to record consent');
    },
  });

  const revokeConsentMut = useMutation({
    mutationFn: ({ consentId, reason }: { consentId: string; reason: string }) =>
      patientApi.revokeConsent(patient.id, consentId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['patient-consents', patient.id] });
      refreshPatient('Consent revoked.');
    },
  });

  const uploadPhotoMut = useMutation({
    mutationFn: () => {
      if (!photoUploadFile) throw new Error('Select a photograph image.');
      const fd = new FormData();
      fd.append('file', photoUploadFile);
      if (user?.username) fd.append('uploadedBy', user.username);
      return patientApi.uploadPhoto(patient.id, fd);
    },
    onSuccess: () => {
      setPhotoUploadFile(null);
      qc.invalidateQueries({ queryKey: ['patient-documents', patient.id] });
      refreshPatient('Updated patient photograph.');
    },
    onError: (e: unknown) => {
      const ex = e as { message?: string; response?: { data?: { detail?: string; message?: string } } };
      setErr(ex?.response?.data?.detail ?? ex?.response?.data?.message ?? ex?.message ?? 'Photograph upload failed');
    },
  });

  const handleDownload = async (doc: DocumentRow) => {
    try {
      const blob = await patientApi.downloadDocumentBlob(patient.id, doc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setErr('Unable to download document.');
    }
  };

  if (editing) {
    return (
      <PatientRegistrationForm
        config={config}
        initialPatient={patient}
        onOpenExisting={() => setEditing(false)}
        onCancel={() => setEditing(false)}
        onSuccess={(_, msg) => {
          setEditing(false);
          refreshPatient(msg);
        }}
      />
    );
  }

  const fullName = formatPatientName(patient);
  const hasPhotoConsent = consents.some((c) => c.consentType === 'PATIENT_PHOTO' && c.status === 'GRANTED');

  return (
    <div className="space-y-4">
      {/* Patient Profile Header */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className="w-16 h-16 shrink-0 flex items-center justify-center overflow-hidden"
              style={{
                borderRadius: 'var(--radius)',
                background: 'var(--mint-100)',
                border: '1px solid var(--line)',
                color: 'var(--green-700)',
              }}
            >
              {photoSrc ? (
                <img src={photoSrc} alt={`${fullName} photograph`} className="w-full h-full object-cover" />
              ) : (
                <User size={26} strokeWidth={1.5} />
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tag">{patient.uhid}</span>
                {patient.temporaryEmergency && (
                  <span className="chip warn">Temp Emergency ({patient.temporaryIdentifier || 'EMG'})</span>
                )}
                <span className={patient.status === 'ACTIVE' ? 'chip ok' : 'chip warn'}>{patient.status}</span>
                {patient.bloodGroup && (
                  <span className={patient.bloodGroupVerified ? 'chip ok' : 'chip warn'}>
                    {patient.bloodGroup} · {patient.bloodGroupVerified ? 'Verified' : 'Unverified'}
                  </span>
                )}
              </div>
              <h2 className="text-[22px] font-normal m-0">{fullName}</h2>
              <p className="text-[13px] m-0" style={{ color: 'var(--muted)' }}>
                {patient.gender} · {formatDobOrAge(patient)} ·{' '}
                {patient.phoneUnavailable || !patient.phone
                  ? `Mobile unavailable${patient.phoneUnavailableReason ? ` (${patient.phoneUnavailableReason})` : ''}`
                  : patient.phone}
                {patient.preferredLanguage ? ` · Language: ${patient.preferredLanguage}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAccessRoute(user?.roles, '/appointments') && (
              <Link
                to={`/app/appointments?uhid=${encodeURIComponent(patient.uhid)}`}
                className="btn ghost"
              >
                <Calendar size={15} strokeWidth={1.75} />
                {user?.queueMode ? 'Issue OPD token' : 'Book appointment'}
              </Link>
            )}
            {canAccessRoute(user?.roles, '/emr') && (
              <Link
                to={`/emr?uhid=${encodeURIComponent(patient.uhid)}`}
                className="btn ghost"
              >
                <FileText size={15} strokeWidth={1.75} />
                Open EMR
              </Link>
            )}
            {canWrite && (
              <button type="button" className="btn ghost" onClick={() => setEditing(true)}>
                <Edit3 size={15} strokeWidth={1.75} />
                Edit demographics
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close patient details">
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {err && (
          <div
            role="alert"
            className="px-4 py-2.5 text-sm"
            style={{
              borderRadius: 'var(--radius)',
              background: 'var(--alert-bg)',
              border: '1px solid var(--alert)',
              color: 'var(--alert)',
            }}
          >
            {err}
          </div>
        )}
        {info && (
          <div
            role="status"
            className="px-4 py-2.5 text-sm"
            style={{
              borderRadius: 'var(--radius)',
              background: 'var(--mint-100)',
              border: '1px solid var(--green-700)',
              color: 'var(--ink)',
            }}
          >
            {info}
          </div>
        )}

        {/* Profile Sub-tabs */}
        <div
          className="inline-flex max-w-full overflow-x-auto"
          style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', background: '#ffffff' }}
          role="tablist"
          aria-label="Patient profile sections"
        >
          {[
            { id: 'overview' as ProfileTab, label: 'Profile & Clinical' },
            { id: 'coverage' as ProfileTab, label: `Coverage (${coverages.length})` },
            { id: 'documents' as ProfileTab, label: `Documents (${documents.length})` },
            { id: 'consents' as ProfileTab, label: `Consents (${consents.length}) & Photo` },
          ].map((t, idx) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSubTab(t.id);
                  setErr('');
                }}
                className="min-h-[36px] px-4 text-xs sm:text-sm cursor-pointer whitespace-nowrap"
                style={{
                  borderLeft: idx > 0 ? '1px solid var(--line)' : undefined,
                  background: active ? 'var(--green-700)' : 'var(--mint-50)',
                  color: active ? '#fff' : 'var(--ink)',
                  fontWeight: active ? 600 : 500,
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </section>

      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {/* Structured Profile Details */}
          <section className="card space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-medium m-0">Demographics, Identifiers &amp; Contacts</h3>
              <span className="tag">Profile</span>
            </div>

            <div className="panel-mint grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Address
                </div>
                <div className="mt-0.5">
                  {[patient.addressLine1, patient.addressLine2, patient.city, patient.state, patient.postalCode, patient.country]
                    .filter(Boolean)
                    .join(', ') || 'Not recorded'}
                </div>
              </div>
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  ABHA &amp; National ID
                </div>
                <div className="mt-0.5">
                  {patient.abhaNumber
                    ? `${patient.abhaNumber}${patient.abhaVerified ? ' (Verified)' : ' (Unverified)'}`
                    : 'No ABHA linked'}
                  {patient.abhaAddress ? ` · ${patient.abhaAddress}` : ''}
                  {patient.nationalIdType && patient.nationalIdNumber
                    ? ` · ${patient.nationalIdType}: ${patient.nationalIdNumber}`
                    : ''}
                </div>
              </div>
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Guardian
                </div>
                <div className="mt-0.5">
                  {patient.guardianName
                    ? `${patient.guardianName}${patient.guardianRelation ? ` (${patient.guardianRelation})` : ''}${patient.guardianPhone ? ` · ${patient.guardianPhone}` : ''}`
                    : 'Not applicable / none'}
                </div>
              </div>
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Emergency Contact
                </div>
                <div className="mt-0.5">
                  {patient.emergencyContactName
                    ? `${patient.emergencyContactName}${patient.emergencyContactRelation ? ` (${patient.emergencyContactRelation})` : ''}${patient.emergencyContactPhone ? ` · ${patient.emergencyContactPhone}` : ''}`
                    : 'None recorded'}
                </div>
              </div>
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Insurance &amp; Ayushman Coverage
                </div>
                <div className="mt-0.5 space-y-1">
                  {coverages.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{coverages[0].providerName} ({coverages[0].maskedNumber})</span>
                      <span className={verificationBadgeClass(coverages[0].verificationStatus)}>
                        {verificationBadgeText(coverages[0])}
                      </span>
                    </div>
                  ) : patient.insuranceProvider ? (
                    `${patient.insuranceProvider}${patient.insurancePolicyNumber ? ` · ****${patient.insurancePolicyNumber.slice(-4)}` : ''}`
                  ) : (
                    'Self-pay / no insurance recorded'
                  )}
                  <div>
                    <button type="button" className="link text-xs" onClick={() => setSubTab('coverage')}>
                      {coverages.length > 0 ? 'Manage coverage & claims →' : '+ Add Ayushman / insurance card →'}
                    </button>
                  </div>
                </div>
              </div>
              <div>
                <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Preferred Language
                </div>
                <div className="mt-0.5">{patient.preferredLanguage || 'English'}</div>
              </div>
            </div>

            {/* Blood group clinical verification */}
            <div className="pt-3 flex flex-wrap items-center justify-between gap-2" style={{ borderTop: '1px solid var(--line)' }}>
              <div className="text-xs">
                <strong style={{ color: 'var(--ink)' }}>
                  Blood group: {patient.bloodGroup || 'Not set'}
                </strong>
                <span className="block" style={{ color: patient.bloodGroup && !patient.bloodGroupVerified ? 'var(--warn-fg)' : 'var(--muted)' }}>
                  {!patient.bloodGroup
                    ? 'Record blood group via Edit demographics before verification.'
                    : patient.bloodGroupVerified
                    ? `Clinically verified${patient.bloodGroupVerifiedBy ? ` by ${patient.bloodGroupVerifiedBy}` : ''}`
                    : 'Unverified self-report — only verified results may be used clinically.'}
                </span>
              </div>
              {canWrite && patient.bloodGroup && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={verifyBgMut.isPending}
                  onClick={() => verifyBgMut.mutate(!patient.bloodGroupVerified)}
                >
                  {patient.bloodGroupVerified ? 'Clear verification' : 'Verify blood group'}
                </button>
              )}
            </div>
          </section>

          {/* Allergies & Clinical Encounters */}
          <div className="space-y-4">
            <section className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-[17px] font-medium m-0">
                  <AlertTriangle size={16} strokeWidth={1.75} style={{ color: 'var(--warn-fg)' }} />
                  Allergies ({allergies.length})
                </h3>
                <span
                  className={
                    patient.allergyStatus === 'KNOWN'
                      ? 'chip bad'
                      : patient.allergyStatus === 'NONE_KNOWN'
                      ? 'chip ok'
                      : 'chip warn'
                  }
                >
                  {formatAllergyStatusLabel(patient.allergyStatus)}
                </span>
              </div>

              {canWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>
                    Baseline:
                  </span>
                  {(['UNKNOWN', 'NONE_KNOWN', 'KNOWN'] as AllergyStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={allergyStatusMut.isPending}
                      onClick={() => allergyStatusMut.mutate(st)}
                      className="btn ghost"
                      style={{
                        minHeight: '28px',
                        padding: '0 10px',
                        fontSize: '12px',
                        background: patient.allergyStatus === st ? 'var(--mint-100)' : undefined,
                      }}
                    >
                      {st === 'NONE_KNOWN' ? 'None known' : st === 'KNOWN' ? 'Known' : 'Unknown'}
                    </button>
                  ))}
                </div>
              )}

              {allergies.length === 0 ? (
                <p className="text-[13px] m-0" style={{ color: 'var(--muted)' }}>
                  {patient.allergyStatus === 'NONE_KNOWN'
                    ? 'Verified: No known allergies (NKDA).'
                    : 'No specific allergens logged yet.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {allergies.map((a) => (
                    <span
                      key={a.id}
                      className={a.severity === 'SEVERE' || a.severity === 'LIFE_THREATENING' ? 'chip bad' : 'chip warn'}
                    >
                      {a.allergenType}: {a.allergenName} ({a.severity})
                    </span>
                  ))}
                </div>
              )}

              {canWrite && (
                <form
                  className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 items-end"
                  style={{ borderTop: '1px solid var(--line)' }}
                  onSubmit={(e) => addAllergyMut.mutate(e)}
                >
                  <div className="field">
                    <label htmlFor="alg-type">Type</label>
                    <select
                      id="alg-type"
                      value={allergyForm.allergenType}
                      onChange={(e) => setAllergyForm({ ...allergyForm, allergenType: e.target.value })}
                    >
                      {['DRUG', 'FOOD', 'ENVIRONMENT', 'LATEX', 'OTHER'].map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="alg-name">Allergen *</label>
                    <input
                      id="alg-name"
                      placeholder="Allergen *"
                      value={allergyForm.allergenName}
                      onChange={(e) => setAllergyForm({ ...allergyForm, allergenName: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="alg-sev">Severity</label>
                    <select
                      id="alg-sev"
                      value={allergyForm.severity}
                      onChange={(e) => setAllergyForm({ ...allergyForm, severity: e.target.value })}
                    >
                      {['MILD', 'MODERATE', 'SEVERE', 'LIFE_THREATENING'].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="submit" className="btn ghost" disabled={addAllergyMut.isPending}>
                    {addAllergyMut.isPending ? 'Adding…' : 'Add allergy'}
                  </button>
                </form>
              )}
            </section>

            <section className="card space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-[17px] font-medium m-0">Clinical encounters ({encounters.length})</h3>
                <Link to="/app/emr" className="link">
                  Open EMR <ArrowRight size={14} strokeWidth={1.75} />
                </Link>
              </div>
              {encounters.length === 0 ? (
                <div className="empty-mint">
                  <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                    No clinical encounters linked to this patient yet.
                  </p>
                </div>
              ) : (
                <div className="t-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Encounter ID</th>
                        <th>Complaint / Type</th>
                        <th className="text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {encounters.map((enc) => (
                        <tr key={enc.id}>
                          <td className="font-mono text-xs">{enc.id.slice(0, 12)}…</td>
                          <td>{enc.chiefComplaint || enc.encounterType}</td>
                          <td className="text-right">
                            <span className="chip ok">{enc.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {subTab === 'coverage' && (
        <PatientCoverageTab patientId={patient.id} patientName={fullName} />
      )}

      {subTab === 'documents' && (
        <div className="harbor-split items-start">
          <section className="card space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--line)' }}>
              <h3 className="text-[17px] font-medium m-0">Uploaded documents ({documents.length})</h3>
              <span className="tag">Documents</span>
            </div>

            {documents.length === 0 ? (
              <div className="empty-mint">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No documents uploaded for {fullName} yet.
                </p>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Type</th>
                      <th>File &amp; Size</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.map((doc) => (
                      <tr key={doc.id}>
                        <td>
                          <div>{doc.title}</div>
                          {doc.notes && (
                            <div className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                              {doc.notes}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="chip duty">{doc.documentType}</span>
                        </td>
                        <td className="text-xs" style={{ color: 'var(--muted)' }}>
                          {doc.fileName} ({formatBytes(doc.fileSize)})
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" className="btn ghost" onClick={() => handleDownload(doc)}>
                              <Download size={14} strokeWidth={1.75} />
                              Download
                            </button>
                            {canWrite && (
                              <button
                                type="button"
                                className="icon-btn"
                                title="Delete document"
                                aria-label={`Delete ${doc.title}`}
                                onClick={() => deleteDocMut.mutate(doc.id)}
                              >
                                <Trash2 size={14} strokeWidth={1.75} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {canWrite && (
            <form className="card space-y-3" onSubmit={(e) => uploadDocMut.mutate(e)}>
              <div className="flex items-center justify-between pb-2" style={{ borderBottom: '1px solid var(--line)' }}>
                <h3 className="text-[17px] font-medium m-0 flex items-center gap-2">
                  <FileUp size={16} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
                  Upload document
                </h3>
                <span className="tag">MinIO S3</span>
              </div>

              <div className="field">
                <label htmlFor="doc-type">Document Type</label>
                <select
                  id="doc-type"
                  value={docForm.documentType}
                  onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value })}
                >
                  {DOCUMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="doc-title">Document Title</label>
                <input
                  id="doc-title"
                  placeholder="e.g. Aadhaar Front / Policy Copy"
                  value={docForm.title}
                  onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="doc-file">File * (PDF / Image, max 10MB)</label>
                <input
                  id="doc-file"
                  type="file"
                  style={{ padding: '6px 10px' }}
                  onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="doc-notes">Notes</label>
                <input
                  id="doc-notes"
                  placeholder="Optional verification notes"
                  value={docForm.notes}
                  onChange={(e) => setDocForm({ ...docForm, notes: e.target.value })}
                />
              </div>
              <button type="submit" className="btn w-full" disabled={uploadDocMut.isPending}>
                {uploadDocMut.isPending ? 'Uploading…' : 'Upload document'}
              </button>
            </form>
          )}
        </div>
      )}

      {subTab === 'consents' && (
        <div className="harbor-split items-start">
          <section className="card space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--line)' }}>
              <h3 className="text-[17px] font-medium m-0 flex items-center gap-2">
                <ShieldCheck size={16} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
                Purpose-specific consents ({consents.length})
              </h3>
              <span className="tag">Consent Ledger</span>
            </div>

            {consents.length === 0 ? (
              <div className="empty-mint">
                <p className="text-sm m-0" style={{ color: 'var(--muted)' }}>
                  No consent records logged for {fullName} yet.
                </p>
              </div>
            ) : (
              <div className="t-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Consent Type</th>
                      <th>Purpose &amp; Signer</th>
                      <th>Status</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consents.map((c) => (
                      <tr key={c.id}>
                        <td className="font-mono text-xs">{c.consentType}</td>
                        <td>
                          <div>{c.purpose || 'Standard hospital consent'}</div>
                          <div className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                            Signed: {c.signedBy || 'Patient'} · v{c.policyVersion || '1.0'}
                          </div>
                        </td>
                        <td>
                          <span className={c.status === 'GRANTED' ? 'chip ok' : c.status === 'REVOKED' ? 'chip bad' : 'chip warn'}>
                            {c.status}
                          </span>
                        </td>
                        <td className="text-right whitespace-nowrap">
                          {canWrite && c.status === 'GRANTED' ? (
                            <button
                              type="button"
                              className="btn ghost"
                              onClick={() => revokeConsentMut.mutate({ consentId: c.id, reason: 'Revoked by patient/staff' })}
                            >
                              Revoke
                            </button>
                          ) : (
                            <span className="text-xs" style={{ color: 'var(--muted)' }}>
                              {c.revocationReason || '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {canWrite && (
            <div className="space-y-4">
              <form className="card space-y-3" onSubmit={(e) => addConsentMut.mutate(e)}>
                <div className="flex items-center justify-between pb-2" style={{ borderBottom: '1px solid var(--line)' }}>
                  <h3 className="text-[17px] font-medium m-0">Record consent</h3>
                  <span className="tag">Purpose-Specific</span>
                </div>
                <div className="field">
                  <label htmlFor="c-type">Consent Type</label>
                  <select
                    id="c-type"
                    value={consentForm.consentType}
                    onChange={(e) => setConsentForm({ ...consentForm, consentType: e.target.value })}
                  >
                    {CONSENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="c-purpose">Purpose</label>
                  <input
                    id="c-purpose"
                    placeholder="Specific purpose"
                    value={consentForm.purpose}
                    onChange={(e) => setConsentForm({ ...consentForm, purpose: e.target.value })}
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="field">
                    <label htmlFor="c-signed">Signed by</label>
                    <input
                      id="c-signed"
                      placeholder="Patient / Guardian"
                      value={consentForm.signedBy}
                      onChange={(e) => setConsentForm({ ...consentForm, signedBy: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="c-witness">Witness</label>
                    <input
                      id="c-witness"
                      placeholder="Staff witness"
                      value={consentForm.witnessName}
                      onChange={(e) => setConsentForm({ ...consentForm, witnessName: e.target.value })}
                    />
                  </div>
                </div>
                <button type="submit" className="btn w-full" disabled={addConsentMut.isPending}>
                  {addConsentMut.isPending ? 'Recording…' : 'Grant consent'}
                </button>
              </form>

              <section className="card space-y-3">
                <div className="flex items-center justify-between pb-2" style={{ borderBottom: '1px solid var(--line)' }}>
                  <h3 className="text-[17px] font-medium m-0 flex items-center gap-2">
                    <Camera size={16} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
                    Patient photograph
                  </h3>
                  <span className={hasPhotoConsent ? 'chip ok' : 'chip warn'}>
                    {hasPhotoConsent ? 'Consent active' : 'No photo consent'}
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="prof-photo-input">Upload / replace photograph</label>
                  <input
                    id="prof-photo-input"
                    type="file"
                    accept="image/*"
                    style={{ padding: '6px 10px' }}
                    onChange={(e) => setPhotoUploadFile(e.target.files?.[0] ?? null)}
                  />
                </div>
                <button
                  type="button"
                  className="btn ghost w-full"
                  disabled={!photoUploadFile || uploadPhotoMut.isPending}
                  onClick={() => uploadPhotoMut.mutate()}
                >
                  {uploadPhotoMut.isPending ? 'Uploading photo…' : 'Upload patient photo'}
                </button>
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
