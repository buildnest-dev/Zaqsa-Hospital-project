import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { insuranceApi, orgApi, patientApi } from '../../lib/api';
import { looksLikeAadhaar } from './PatientCoverageTab';
import { useAuth } from '../../contexts/AuthContext';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { formatDobOrAge, formatPatientName } from './types';
import type { AgeUnit, AllergyStatus, PatientRow, RegistrationConfig } from './types';

interface Props {
  config?: RegistrationConfig;
  initialPatient?: PatientRow | null;
  onSuccess: (patient: PatientRow, msg: string) => void;
  onOpenExisting: (patientId: string) => void;
  onCancel: () => void;
}

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const CONSENT_OPTIONS: { type: string; label: string; purpose: string }[] = [
  { type: 'GENERAL_TREATMENT', label: 'General treatment', purpose: 'Clinical consultation & hospital treatment' },
  { type: 'PATIENT_PHOTO', label: 'Patient photograph', purpose: 'Patient identification & clinical chart photograph' },
  { type: 'DOCUMENT_STORAGE', label: 'Document storage', purpose: 'Digital storage of identity & clinical records' },
  { type: 'DATA_SHARING_ABDM', label: 'ABHA / ABDM exchange', purpose: 'Optional health record exchange via ABDM' },
];

function normalizePhone(v: string): string {
  return v.trim().replace(/[\s()-]/g, '');
}

export function PatientRegistrationForm({ config, initialPatient, onSuccess, onOpenExisting, onCancel }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const isEdit = Boolean(initialPatient?.id);

  const { data: tenantBranches = [] } = useQuery<{ id: number; code: string }[]>({
    queryKey: ['tenant-branches', user?.tenantId ?? 1],
    queryFn: () => orgApi.listBranches(user?.tenantId ?? 1),
    enabled: Boolean(user?.tenantId),
    retry: false,
  });
  const activeBranchCode =
    tenantBranches.find((b) => Number(b.id) === Number(user?.branchId ?? 1))?.code
    || tenantBranches[0]?.code
    || 'MUM';

  const allowEstimatedAge = config?.allowEstimatedAge ?? true;
  const defaultAgeUnit = config?.defaultAgeUnit ?? 'YEARS';
  const addressMode = config?.addressMode ?? 'OPTIONAL';
  const languages = config?.supportedLanguages?.length
    ? config.supportedLanguages
    : ['English', 'Hindi', 'Marathi', 'Tamil', 'Telugu', 'Bengali', 'Urdu'];
  const defaultLang = config?.defaultLanguage ?? 'English';
  const requirePhotoConsent = config?.requirePhotoConsent ?? true;

  const [temporaryEmergency, setTemporaryEmergency] = useState(Boolean(initialPatient?.temporaryEmergency));
  const [temporaryIdentifier, setTemporaryIdentifier] = useState(initialPatient?.temporaryIdentifier ?? '');
  const [firstName, setFirstName] = useState(initialPatient?.firstName ?? '');
  const [middleName, setMiddleName] = useState(initialPatient?.middleName ?? '');
  const [lastName, setLastName] = useState(initialPatient?.lastName ?? '');
  const [gender, setGender] = useState(initialPatient?.gender ?? 'MALE');

  const [ageMode, setAgeMode] = useState<'DOB' | 'ESTIMATED'>(
    initialPatient?.ageEstimated && !initialPatient?.dateOfBirth ? 'ESTIMATED' : 'DOB',
  );
  const [dateOfBirth, setDateOfBirth] = useState(initialPatient?.dateOfBirth ?? '1990-01-01');
  const [estimatedAge, setEstimatedAge] = useState(
    initialPatient?.estimatedAge != null ? String(initialPatient.estimatedAge) : '',
  );
  const [estimatedAgeUnit, setEstimatedAgeUnit] = useState<AgeUnit>(initialPatient?.estimatedAgeUnit ?? defaultAgeUnit);

  const [phoneUnavailable, setPhoneUnavailable] = useState(Boolean(initialPatient?.phoneUnavailable));
  const [phoneUnavailableReason, setPhoneUnavailableReason] = useState(initialPatient?.phoneUnavailableReason ?? '');
  const [phone, setPhone] = useState(initialPatient?.phone ?? '');
  const [alternatePhone, setAlternatePhone] = useState(initialPatient?.alternatePhone ?? '');
  const [email, setEmail] = useState(initialPatient?.email ?? '');

  const [addressLine1, setAddressLine1] = useState(initialPatient?.addressLine1 ?? '');
  const [addressLine2, setAddressLine2] = useState(initialPatient?.addressLine2 ?? '');
  const [city, setCity] = useState(initialPatient?.city ?? '');
  const [stateVal, setStateVal] = useState(initialPatient?.state ?? '');
  const [postalCode, setPostalCode] = useState(initialPatient?.postalCode ?? '');
  const [country, setCountry] = useState(initialPatient?.country ?? config?.defaultCountry ?? 'India');

  const [preferredLanguage, setPreferredLanguage] = useState(initialPatient?.preferredLanguage ?? defaultLang);

  const [guardianName, setGuardianName] = useState(initialPatient?.guardianName ?? '');
  const [guardianRelation, setGuardianRelation] = useState(initialPatient?.guardianRelation ?? '');
  const [guardianPhone, setGuardianPhone] = useState(initialPatient?.guardianPhone ?? '');

  const [emergencyContactName, setEmergencyContactName] = useState(initialPatient?.emergencyContactName ?? '');
  const [emergencyContactRelation, setEmergencyContactRelation] = useState(initialPatient?.emergencyContactRelation ?? '');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(initialPatient?.emergencyContactPhone ?? '');

  const [abhaNumber, setAbhaNumber] = useState(initialPatient?.abhaNumber ?? '');
  const [abhaAddress, setAbhaAddress] = useState(initialPatient?.abhaAddress ?? '');
  const [abhaVerified, setAbhaVerified] = useState(Boolean(initialPatient?.abhaVerified));
  const [nationalIdType, setNationalIdType] = useState(initialPatient?.nationalIdType ?? '');
  const [nationalIdNumber, setNationalIdNumber] = useState(initialPatient?.nationalIdNumber ?? '');

  const [bloodGroup, setBloodGroup] = useState(initialPatient?.bloodGroup ?? '');
  const [bloodGroupVerified, setBloodGroupVerified] = useState(Boolean(initialPatient?.bloodGroupVerified));

  const [allergyStatus, setAllergyStatus] = useState<AllergyStatus>(initialPatient?.allergyStatus ?? 'UNKNOWN');
  const [firstAllergyName, setFirstAllergyName] = useState('');
  const [firstAllergyType, setFirstAllergyType] = useState('DRUG');
  const [firstAllergySeverity, setFirstAllergySeverity] = useState('MODERATE');
  const [firstAllergyReaction, setFirstAllergyReaction] = useState('');

  const [insuranceProvider, setInsuranceProvider] = useState(initialPatient?.insuranceProvider ?? '');
  const [insurancePolicyNumber, setInsurancePolicyNumber] = useState(initialPatient?.insurancePolicyNumber ?? '');
  const [insuranceGroupNumber, setInsuranceGroupNumber] = useState(initialPatient?.insuranceGroupNumber ?? '');
  const [insuranceValidUntil, setInsuranceValidUntil] = useState(initialPatient?.insuranceValidUntil ?? '');

  const [hasCoverage, setHasCoverage] = useState(false);
  const [covType, setCovType] = useState<'AYUSHMAN_BHARAT' | 'PRIVATE_INSURANCE' | 'OTHER_GOVT_SCHEME'>('AYUSHMAN_BHARAT');
  const [covProvider, setCovProvider] = useState('Ayushman Bharat PM-JAY');
  const [covNumber, setCovNumber] = useState('');
  const [covHolder, setCovHolder] = useState('');
  const [covRelation, setCovRelation] = useState('SELF');
  const [covValidTo, setCovValidTo] = useState('');
  const [covSumInsured, setCovSumInsured] = useState('');

  const [selectedConsents, setSelectedConsents] = useState<string[]>(['GENERAL_TREATMENT']);
  const [consentSignedBy, setConsentSignedBy] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  const [dupMatches, setDupMatches] = useState<PatientRow[]>([]);
  const [bypassDuplicateCheck, setBypassDuplicateCheck] = useState(false);
  const [err, setErr] = useState('');
  const [dupNote, setDupNote] = useState('');

  const buildPayload = (bypass = bypassDuplicateCheck): Record<string, unknown> => {
    const consentsPayload =
      !isEdit && selectedConsents.length > 0
        ? selectedConsents.map((ct) => {
            const meta = CONSENT_OPTIONS.find((o) => o.type === ct);
            return {
              consentType: ct,
              status: 'GRANTED',
              purpose: meta?.purpose ?? ct,
              policyVersion: '2026.1',
              signedBy:
                consentSignedBy.trim() ||
                [firstName, lastName].filter(Boolean).join(' ').trim() ||
                user?.username ||
                'Patient / Guardian',
            };
          })
        : undefined;

    const initialAllergies =
      !isEdit && allergyStatus === 'KNOWN' && firstAllergyName.trim()
        ? [
            {
              allergenType: firstAllergyType,
              allergenName: firstAllergyName.trim(),
              severity: firstAllergySeverity,
              reaction: firstAllergyReaction.trim() || undefined,
              verificationStatus: 'CONFIRMED',
            },
          ]
        : undefined;

    return {
      branchId: String(user?.branchId ?? 1),
      branchCode: activeBranchCode,
      temporaryEmergency,
      temporaryIdentifier: temporaryEmergency && temporaryIdentifier.trim() ? temporaryIdentifier.trim() : undefined,
      firstName: firstName.trim() || undefined,
      middleName: middleName.trim() || undefined,
      lastName: lastName.trim() || undefined,
      dateOfBirth: ageMode === 'DOB' && dateOfBirth ? dateOfBirth : undefined,
      ageEstimated: ageMode === 'ESTIMATED',
      estimatedAge: ageMode === 'ESTIMATED' && estimatedAge !== '' ? Number(estimatedAge) : undefined,
      estimatedAgeUnit: ageMode === 'ESTIMATED' ? estimatedAgeUnit : undefined,
      gender,
      bloodGroup: bloodGroup || undefined,
      bloodGroupVerified: bloodGroup ? bloodGroupVerified : false,
      allergyStatus: initialAllergies ? 'KNOWN' : allergyStatus,
      phone: phoneUnavailable ? undefined : normalizePhone(phone) || undefined,
      phoneUnavailable: phoneUnavailable || !normalizePhone(phone),
      phoneUnavailableReason: phoneUnavailable ? phoneUnavailableReason.trim() || 'Unavailable at intake' : undefined,
      alternatePhone: normalizePhone(alternatePhone) || undefined,
      email: email.trim() || undefined,
      addressLine1: addressLine1.trim() || undefined,
      addressLine2: addressLine2.trim() || undefined,
      city: city.trim() || undefined,
      state: stateVal.trim() || undefined,
      postalCode: postalCode.trim() || undefined,
      country: country.trim() || undefined,
      preferredLanguage: preferredLanguage || undefined,
      nationalIdType: nationalIdType.trim() || undefined,
      nationalIdNumber: nationalIdNumber.trim() || undefined,
      abhaNumber: abhaNumber.trim() || undefined,
      abhaAddress: abhaAddress.trim() || undefined,
      abhaVerified: abhaNumber.trim() ? abhaVerified : false,
      guardianName: guardianName.trim() || undefined,
      guardianRelation: guardianRelation.trim() || undefined,
      guardianPhone: normalizePhone(guardianPhone) || undefined,
      emergencyContactName: emergencyContactName.trim() || undefined,
      emergencyContactRelation: emergencyContactRelation.trim() || undefined,
      emergencyContactPhone: normalizePhone(emergencyContactPhone) || undefined,
      insuranceProvider: insuranceProvider.trim() || undefined,
      insurancePolicyNumber: insurancePolicyNumber.trim() || undefined,
      insuranceGroupNumber: insuranceGroupNumber.trim() || undefined,
      insuranceValidUntil: insuranceValidUntil || undefined,
      bypassDuplicateCheck: bypass,
      initialAllergies,
      initialConsents: consentsPayload,
    };
  };

  const dupCheckMut = useMutation({
    mutationFn: () => patientApi.checkDuplicates(buildPayload(true)),
    onSuccess: (matches: PatientRow[]) => {
      setDupMatches(matches);
      setDupNote(matches.length === 0 ? 'No duplicate patient records matched these identifiers.' : '');
      setErr('');
    },
    onError: () => {
      setErr('Unable to run duplicate check.');
    },
  });

  const saveMut = useMutation({
    mutationFn: async (bypass: boolean) => {
      if (!isEdit && hasCoverage) {
        const trimmedNum = covNumber.trim();
        if (!trimmedNum) {
          throw new Error('Enter the Ayushman / insurance card or policy number, or uncheck "Has insurance or Ayushman card".');
        }
        if (looksLikeAadhaar(trimmedNum)) {
          throw new Error('Aadhaar numbers (12 digits) must not be stored. Enter your PM-JAY ID or insurer policy number.');
        }
        if (!covProvider.trim()) {
          throw new Error('Insurer / scheme name is required.');
        }
      }
      const payload = buildPayload(bypass);
      const saved: PatientRow = isEdit && initialPatient
        ? await patientApi.update(initialPatient.id, payload)
        : await patientApi.register(payload);

      if (!isEdit && hasCoverage && saved.id) {
        await insuranceApi.createCoverage(saved.id, {
          coverageType: covType,
          providerName: covProvider.trim(),
          cardOrPolicyNumber: covNumber.trim(),
          policyHolderName: (covHolder.trim() || `${firstName} ${lastName}`.trim() || saved.uhid),
          relationshipToPatient: covRelation,
          validTo: covValidTo || null,
          sumInsured: covSumInsured ? Number(covSumInsured) : null,
        });
      }

      if (!isEdit && photoFile && saved.id) {
        const fd = new FormData();
        fd.append('file', photoFile);
        if (user?.username) fd.append('uploadedBy', user.username);
        try {
          return await patientApi.uploadPhoto(saved.id, fd);
        } catch {
          return saved;
        }
      }
      return saved;
    },
    onSuccess: (saved: PatientRow) => {
      qc.invalidateQueries({ queryKey: ['patients-search'] });
      qc.invalidateQueries({ queryKey: ['dashboard-patients'] });
      qc.invalidateQueries({ queryKey: ['patient-detail', saved.id] });
      qc.invalidateQueries({ queryKey: ['patient-duplicates'] });
      onSuccess(
        saved,
        isEdit
          ? `Updated demographics for ${formatPatientName(saved)} (${saved.uhid}).`
          : `Registered ${formatPatientName(saved)} — UHID ${saved.uhid}.`,
      );
    },
    onError: async (e: unknown) => {
      const ex = e as {
        response?: { status?: number; data?: { message?: string; detail?: string; error?: string; errors?: Record<string, string> } };
      };
      const status = ex?.response?.status;
      if (status === 409) {
        setErr('Potential duplicate patient detected. Review matches below or explicitly bypass duplicate check.');
        try {
          const matches = await patientApi.checkDuplicates(buildPayload(true));
          setDupMatches(matches);
        } catch {
          /* ignore */
        }
        return;
      }
      const fieldErrs = ex?.response?.data?.errors
        ? Object.entries(ex.response.data.errors)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ')
        : '';
      setErr(
        fieldErrs ||
          ex?.response?.data?.detail ||
          ex?.response?.data?.message ||
          ex?.response?.data?.error ||
          'Patient save failed',
      );
    },
  });

  const toggleConsent = (type: string) => {
    setSelectedConsents((prev) => (prev.includes(type) ? prev.filter((x) => x !== type) : [...prev, type]));
  };

  const photoConsentSelected = selectedConsents.includes('PATIENT_PHOTO');

  return (
    <form
      className="card space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        setErr('');
        if (!isEdit && photoFile && requirePhotoConsent && !photoConsentSelected) {
          setErr('Enable the "Patient photograph" consent record before uploading a patient photograph.');
          return;
        }
        saveMut.mutate(bypassDuplicateCheck);
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-3 pb-3"
        style={{ borderBottom: '1px solid var(--line)' }}
      >
        <div>
          <span className="tag">{isEdit ? `Edit · ${initialPatient?.uhid}` : 'UHID: System-generated on save'}</span>
          <h2 className="text-[20px] font-medium mt-2 mb-0.5 flex items-center gap-2">
            <UserPlus size={18} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
            {isEdit ? `Edit profile — ${formatPatientName(initialPatient!)}` : 'New patient registration'}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {!isEdit && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => dupCheckMut.mutate()}
              disabled={dupCheckMut.isPending}
            >
              {dupCheckMut.isPending ? 'Checking…' : 'Check duplicates'}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close form">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {err && (
        <div
          role="alert"
          className="px-4 py-3 text-sm"
          style={{
            borderRadius: 'var(--radius)',
            border: '1px solid var(--alert)',
            background: 'var(--alert-bg)',
            color: 'var(--alert)',
          }}
        >
          {err}
        </div>
      )}

      {dupNote && (
        <div
          className="px-4 py-2.5 text-xs flex items-center gap-2"
          style={{
            borderRadius: 'var(--radius)',
            background: 'var(--mint-100)',
            color: 'var(--green-700)',
          }}
        >
          <CheckCircle2 size={15} strokeWidth={1.75} />
          {dupNote}
        </div>
      )}

      {dupMatches.length > 0 && (
        <div
          className="p-4 space-y-3"
          style={{
            borderRadius: 'var(--radius)',
            background: 'var(--warn-bg)',
            border: '1px solid rgba(122, 82, 18, 0.3)',
            color: 'var(--warn-fg)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold flex items-center gap-2">
              <AlertTriangle size={16} strokeWidth={1.75} />
              Potential duplicate patient record(s) found ({dupMatches.length})
            </span>
            {!isEdit && (
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={bypassDuplicateCheck}
                  onChange={(e) => setBypassDuplicateCheck(e.target.checked)}
                />
                Confirm distinct patient (bypass duplicate lock)
              </label>
            )}
          </div>
          <div className="t-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>UHID</th>
                  <th>Name</th>
                  <th>Sex / Age</th>
                  <th>Mobile / ABHA</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {dupMatches.map((m) => (
                  <tr key={m.id}>
                    <td className="font-mono text-xs">{m.uhid}</td>
                    <td>{formatPatientName(m)}</td>
                    <td style={{ color: 'var(--muted)' }}>
                      {m.gender} · {formatDobOrAge(m)}
                    </td>
                    <td>{m.phone || m.abhaNumber || '—'}</td>
                    <td className="text-right">
                      <button type="button" className="btn ghost" onClick={() => onOpenExisting(m.id)}>
                        Open existing profile
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 1. Identity & Emergency Mode */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-medium m-0">1. Identity, Sex &amp; Date of Birth</h3>
          {!isEdit && (
            <label
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium cursor-pointer"
              style={{
                borderRadius: 'var(--radius)',
                background: temporaryEmergency ? 'var(--warn-bg)' : 'var(--mint-50)',
                border: '1px solid var(--line)',
                color: temporaryEmergency ? 'var(--warn-fg)' : 'var(--ink)',
              }}
            >
              <input
                type="checkbox"
                checked={temporaryEmergency}
                onChange={(e) => setTemporaryEmergency(e.target.checked)}
              />
              Temporary emergency identity (name optional)
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {temporaryEmergency && (
            <div className="field">
              <label htmlFor="reg-temp-id">Temporary Emergency Ref</label>
              <input
                id="reg-temp-id"
                placeholder="Auto-generated if blank (EMG-...)"
                value={temporaryIdentifier}
                onChange={(e) => setTemporaryIdentifier(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="reg-fname">First Name {temporaryEmergency ? '(optional)' : '*'}</label>
            <input
              id="reg-fname"
              placeholder={temporaryEmergency ? 'Unknown / optional' : 'First Name *'}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required={!temporaryEmergency}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-mname">Middle Name</label>
            <input
              id="reg-mname"
              placeholder="Middle Name"
              value={middleName}
              onChange={(e) => setMiddleName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-lname">Last Name {temporaryEmergency ? '(optional)' : '*'}</label>
            <input
              id="reg-lname"
              placeholder={temporaryEmergency ? 'Optional emergency alias' : 'Last Name *'}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required={!temporaryEmergency}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-gender">Sex *</label>
            <select id="reg-gender" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
              <option value="OTHER">Other</option>
              <option value="UNKNOWN">Unknown</option>
            </select>
          </div>
        </div>

        {/* DOB vs Estimated Age */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          {allowEstimatedAge && (
            <div className="field">
              <label>DOB / Estimated Age Mode</label>
              <div
                className="inline-flex w-full"
                style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', overflow: 'hidden' }}
              >
                <button
                  type="button"
                  onClick={() => setAgeMode('DOB')}
                  className="flex-1 min-h-[36px] text-xs font-medium cursor-pointer"
                  style={{
                    background: ageMode === 'DOB' ? 'var(--green-700)' : 'var(--mint-50)',
                    color: ageMode === 'DOB' ? '#fff' : 'var(--ink)',
                  }}
                >
                  Exact DOB
                </button>
                <button
                  type="button"
                  onClick={() => setAgeMode('ESTIMATED')}
                  className="flex-1 min-h-[36px] text-xs font-medium cursor-pointer"
                  style={{
                    borderLeft: '1px solid var(--line)',
                    background: ageMode === 'ESTIMATED' ? 'var(--green-700)' : 'var(--mint-50)',
                    color: ageMode === 'ESTIMATED' ? '#fff' : 'var(--ink)',
                  }}
                >
                  Estimated Age
                </button>
              </div>
            </div>
          )}

          {ageMode === 'DOB' ? (
            <div className="field">
              <label htmlFor="reg-dob">Date of Birth {temporaryEmergency ? '(optional)' : '*'}</label>
              <input
                id="reg-dob"
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                required={!temporaryEmergency}
              />
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="reg-est-age">Estimated Age {temporaryEmergency ? '(optional)' : '*'}</label>
                <input
                  id="reg-est-age"
                  type="number"
                  min={0}
                  max={150}
                  placeholder="e.g. 34"
                  value={estimatedAge}
                  onChange={(e) => setEstimatedAge(e.target.value)}
                  required={!temporaryEmergency}
                />
              </div>
              <div className="field">
                <label htmlFor="reg-est-unit">Age Unit</label>
                <select
                  id="reg-est-unit"
                  value={estimatedAgeUnit}
                  onChange={(e) => setEstimatedAgeUnit(e.target.value as AgeUnit)}
                >
                  {(['YEARS', 'MONTHS', 'WEEKS', 'DAYS'] as AgeUnit[]).map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="reg-lang">Preferred Language (Configurable)</label>
            <select
              id="reg-lang"
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
            >
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* 2. Contact & Address */}
      <section className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--line)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-medium m-0">2. Mobile, Contact &amp; Address ({addressMode.toLowerCase()})</h3>
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: 'var(--muted)' }}>
            <input
              type="checkbox"
              checked={phoneUnavailable}
              onChange={(e) => setPhoneUnavailable(e.target.checked)}
            />
            Mobile number unavailable
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {!phoneUnavailable ? (
            <div className="field">
              <label htmlFor="reg-phone">Mobile Number (optional if unavailable)</label>
              <input
                id="reg-phone"
                placeholder="+919876543210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="reg-phone-reason">Reason mobile unavailable</label>
              <input
                id="reg-phone-reason"
                placeholder="Unconscious / No phone / Minor"
                value={phoneUnavailableReason}
                onChange={(e) => setPhoneUnavailableReason(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="reg-alt-phone">Alternate Phone</label>
            <input
              id="reg-alt-phone"
              placeholder="+91..."
              value={alternatePhone}
              onChange={(e) => setAlternatePhone(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-email">Email</label>
            <input
              id="reg-email"
              type="email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-city">
              City {addressMode === 'REQUIRED' || addressMode === 'CITY_ONLY' ? '*' : ''}
            </label>
            <input
              id="reg-city"
              placeholder="City"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              required={!temporaryEmergency && (addressMode === 'REQUIRED' || addressMode === 'CITY_ONLY')}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-addr1">Address Line 1 {addressMode === 'REQUIRED' ? '*' : ''}</label>
            <input
              id="reg-addr1"
              placeholder="House / street / locality"
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
              required={!temporaryEmergency && addressMode === 'REQUIRED'}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-addr2">Address Line 2</label>
            <input
              id="reg-addr2"
              placeholder="Apartment / landmark"
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-state">State</label>
            <input id="reg-state" placeholder="State" value={stateVal} onChange={(e) => setStateVal(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="reg-pin">Postal Code / Country</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                id="reg-pin"
                placeholder="PIN"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
              />
              <input
                aria-label="Country"
                placeholder="Country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3. Guardian & Emergency Contact */}
      <section className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--line)' }}>
        <h3 className="text-[15px] font-medium m-0">3. Guardian (where applicable) &amp; Emergency Contact (optional)</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="field">
            <label htmlFor="reg-guard-name">Guardian Name</label>
            <input
              id="reg-guard-name"
              placeholder="Parent / Legal guardian name"
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-guard-rel">Guardian Relationship</label>
            <input
              id="reg-guard-rel"
              placeholder="Mother / Father / Spouse"
              value={guardianRelation}
              onChange={(e) => setGuardianRelation(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-guard-phone">Guardian Phone</label>
            <input
              id="reg-guard-phone"
              placeholder="+91..."
              value={guardianPhone}
              onChange={(e) => setGuardianPhone(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-emg-name">Emergency Contact Name</label>
            <input
              id="reg-emg-name"
              placeholder="Emergency contact full name"
              value={emergencyContactName}
              onChange={(e) => setEmergencyContactName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-emg-rel">Relationship</label>
            <input
              id="reg-emg-rel"
              placeholder="Sibling / Spouse / Friend"
              value={emergencyContactRelation}
              onChange={(e) => setEmergencyContactRelation(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-emg-phone">Emergency Contact Phone</label>
            <input
              id="reg-emg-phone"
              placeholder="+91..."
              value={emergencyContactPhone}
              onChange={(e) => setEmergencyContactPhone(e.target.value)}
            />
          </div>
        </div>
      </section>

      {/* 4. Clinical Baseline: Blood Group, Allergies, ABHA, Insurance */}
      <section className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--line)' }}>
        <h3 className="text-[15px] font-medium m-0">4. Clinical Baseline, ABHA &amp; Insurance</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
          <div className="field">
            <label htmlFor="reg-bg">Blood Group</label>
            <select id="reg-bg" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
              <option value="">Unknown / Not recorded</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
            {bloodGroup && (
              <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={bloodGroupVerified}
                  onChange={(e) => setBloodGroupVerified(e.target.checked)}
                />
                Verified lab/clinical result (unverified excluded clinically)
              </label>
            )}
          </div>

          <div className="field">
            <label htmlFor="reg-allergy-status">Allergies Baseline</label>
            <select
              id="reg-allergy-status"
              value={allergyStatus}
              onChange={(e) => setAllergyStatus(e.target.value as AllergyStatus)}
            >
              <option value="UNKNOWN">Unknown / Not yet assessed</option>
              <option value="NONE_KNOWN">None known (NKDA)</option>
              <option value="KNOWN">Known allergies</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="reg-abha-num">ABHA Number (Optional)</label>
            <input
              id="reg-abha-num"
              placeholder="XX-XXXX-XXXX-XXXX"
              value={abhaNumber}
              onChange={(e) => setAbhaNumber(e.target.value)}
            />
            {abhaNumber.trim() && (
              <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={abhaVerified}
                  onChange={(e) => setAbhaVerified(e.target.checked)}
                />
                ABHA verified via ABDM
              </label>
            )}
          </div>

          <div className="field">
            <label htmlFor="reg-abha-addr">ABHA Address</label>
            <input
              id="reg-abha-addr"
              placeholder="name@abdm"
              value={abhaAddress}
              onChange={(e) => setAbhaAddress(e.target.value)}
            />
          </div>
        </div>

        {!isEdit && allergyStatus === 'KNOWN' && (
          <div className="panel-mint grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="field">
              <label htmlFor="reg-alg-type">Initial Allergen Type</label>
              <select id="reg-alg-type" value={firstAllergyType} onChange={(e) => setFirstAllergyType(e.target.value)}>
                {['DRUG', 'FOOD', 'ENVIRONMENT', 'LATEX', 'OTHER'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="reg-alg-name">Allergen Name *</label>
              <input
                id="reg-alg-name"
                placeholder="e.g. Penicillin"
                value={firstAllergyName}
                onChange={(e) => setFirstAllergyName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="reg-alg-sev">Severity</label>
              <select
                id="reg-alg-sev"
                value={firstAllergySeverity}
                onChange={(e) => setFirstAllergySeverity(e.target.value)}
              >
                {['MILD', 'MODERATE', 'SEVERE', 'LIFE_THREATENING'].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="reg-alg-rx">Reaction</label>
              <input
                id="reg-alg-rx"
                placeholder="Rash / Anaphylaxis"
                value={firstAllergyReaction}
                onChange={(e) => setFirstAllergyReaction(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="field">
            <label htmlFor="reg-ins-prov">Insurance Provider (Optional)</label>
            <input
              id="reg-ins-prov"
              placeholder="PM-JAY / Star Health / CGHS"
              value={insuranceProvider}
              onChange={(e) => setInsuranceProvider(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-ins-pol">Policy Number</label>
            <input
              id="reg-ins-pol"
              placeholder="Policy #"
              value={insurancePolicyNumber}
              onChange={(e) => setInsurancePolicyNumber(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-ins-grp">Group / Card Number</label>
            <input
              id="reg-ins-grp"
              placeholder="Group #"
              value={insuranceGroupNumber}
              onChange={(e) => setInsuranceGroupNumber(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-ins-exp">National ID (Optional)</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder="ID Type"
                value={nationalIdType}
                onChange={(e) => setNationalIdType(e.target.value)}
              />
              <input
                placeholder="ID Number"
                value={nationalIdNumber}
                onChange={(e) => setNationalIdNumber(e.target.value)}
              />
            </div>
          </div>
        </div>
        {insuranceProvider.trim() && (
          <div className="field max-w-xs">
            <label htmlFor="reg-ins-valid">Insurance Valid Until</label>
            <input
              id="reg-ins-valid"
              type="date"
              value={insuranceValidUntil}
              onChange={(e) => setInsuranceValidUntil(e.target.value)}
            />
          </div>
        )}

        {!isEdit && (
          <div className="panel-mint space-y-3 mt-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer" style={{ color: 'var(--ink)' }}>
              <input
                type="checkbox"
                checked={hasCoverage}
                onChange={(e) => setHasCoverage(e.target.checked)}
              />
              Has insurance or Ayushman Bharat (PM-JAY) card (optional)
            </label>
            {hasCoverage && (
              <div className="space-y-3">
                <p className="text-[11px] m-0" style={{ color: 'var(--warn-fg)' }}>
                  Saved as Not verified (manual verification only; not verified with NHA or insurer). Do not enter Aadhaar numbers.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="field">
                    <label htmlFor="reg-cov-type">Coverage Type</label>
                    <select id="reg-cov-type" value={covType} onChange={(e) => setCovType(e.target.value as 'AYUSHMAN_BHARAT' | 'PRIVATE_INSURANCE' | 'OTHER_GOVT_SCHEME')}>
                      <option value="AYUSHMAN_BHARAT">Ayushman Bharat (PM-JAY)</option>
                      <option value="PRIVATE_INSURANCE">Private Health Insurance</option>
                      <option value="OTHER_GOVT_SCHEME">Other Govt Scheme</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-prov">Insurer / TPA / Scheme *</label>
                    <input id="reg-cov-prov" value={covProvider} onChange={(e) => setCovProvider(e.target.value)} placeholder="PM-JAY / Star Health" />
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-num">Card / Policy Number *</label>
                    <input id="reg-cov-num" value={covNumber} onChange={(e) => setCovNumber(e.target.value)} placeholder="PMJAY-DEMO-9001" />
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-holder">Policy Holder Name</label>
                    <input id="reg-cov-holder" value={covHolder} onChange={(e) => setCovHolder(e.target.value)} placeholder="Defaults to patient name" />
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-rel">Relationship</label>
                    <select id="reg-cov-rel" value={covRelation} onChange={(e) => setCovRelation(e.target.value)}>
                      <option value="SELF">Self</option>
                      <option value="SPOUSE">Spouse</option>
                      <option value="CHILD">Child</option>
                      <option value="PARENT">Parent</option>
                      <option value="DEPENDENT">Dependent</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-valid">Valid To</label>
                    <input id="reg-cov-valid" type="date" value={covValidTo} onChange={(e) => setCovValidTo(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="reg-cov-sum">Sum Insured (INR)</label>
                    <input id="reg-cov-sum" type="number" min="0" step="0.01" value={covSumInsured} onChange={(e) => setCovSumInsured(e.target.value)} placeholder="500000" />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. Initial Consents & Optional Patient Photograph */}
      {!isEdit && (
        <section className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--line)' }}>
          <h3 className="text-[15px] font-medium m-0 flex items-center gap-2">
            <ShieldCheck size={16} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
            5. Purpose-Specific Consents &amp; Optional Photograph
          </h3>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="panel-mint space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--green-700)' }}>
                Record purpose-specific consent(s)
              </div>
              <div className="space-y-2">
                {CONSENT_OPTIONS.map((opt) => (
                  <label key={opt.type} className="flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={selectedConsents.includes(opt.type)}
                      onChange={() => toggleConsent(opt.type)}
                    />
                    <span>
                      <strong style={{ color: 'var(--ink)' }}>{opt.label}</strong>
                      <span className="block" style={{ color: 'var(--muted)' }}>
                        {opt.purpose}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="field pt-1">
                <label htmlFor="reg-consent-signer">Signed by (patient / guardian name)</label>
                <input
                  id="reg-consent-signer"
                  placeholder="Defaults to patient or staff signer"
                  value={consentSignedBy}
                  onChange={(e) => setConsentSignedBy(e.target.value)}
                />
              </div>
            </div>

            <div className="card space-y-3" style={{ padding: '16px' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--ink)' }}>
                  <Camera size={15} strokeWidth={1.75} style={{ color: 'var(--green-700)' }} />
                  Patient Photograph (Optional)
                </span>
                <span className={photoConsentSelected ? 'chip ok' : 'chip warn'}>
                  {photoConsentSelected ? 'Photo consent granted' : 'Requires photo consent'}
                </span>
              </div>
              <div className="field">
                <label htmlFor="reg-photo-file">Select photograph image (JPEG / PNG / WebP)</label>
                <input
                  id="reg-photo-file"
                  type="file"
                  accept="image/*"
                  style={{ padding: '6px 10px' }}
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                />
              </div>
              {photoFile && (
                <div className="flex items-center justify-between text-xs" style={{ color: 'var(--green-700)' }}>
                  <span>Selected: {photoFile.name}</span>
                  <button type="button" className="link text-xs" onClick={() => setPhotoFile(null)}>
                    Remove
                  </button>
                </div>
              )}
              {requirePhotoConsent && !photoConsentSelected && (
                <p className="text-[11px] m-0" style={{ color: 'var(--muted)' }}>
                  Per hospital policy, patient photograph upload is enabled only when "Patient photograph" consent is granted.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={saveMut.isPending}>
          {saveMut.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Register patient'}
        </button>
      </div>
    </form>
  );
}
