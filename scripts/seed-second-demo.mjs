#!/usr/bin/env node
/**
 * Idempotent seed script for the second demo hospital:
 *   Name:     CityCare Demo Hospital
 *   Slug:     citycare-demo
 *   TenantId: 30003
 *
 * Safe to run multiple times (creates zero duplicates) and never modifies
 * tenant 1 (zaqsa-demo) or tenant 30002 (aarogya-demo).
 *
 * Required environment variables:
 *   MYSQL_PASSWORD       MySQL / TiDB password
 *   SEED_DEMO_PASSWORD   Password assigned to CityCare staff users (never hardcoded)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

const TENANT_ID = 30003;
const HOSPITAL_NAME = 'CityCare Demo Hospital';
const HOSPITAL_SLUG = 'citycare-demo';

const DB = process.env.MYSQL_DATABASE || 'zaqsa_hospital';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function uuidFromTag(tag) {
  const b = Buffer.from(crypto.createHash('sha256').update(String(tag)).digest().subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function uuidToBin(uuidStr) {
  return Buffer.from(String(uuidStr).replace(/-/g, ''), 'hex');
}

function longToUuidBuf(num) {
  return Buffer.from(BigInt(num).toString(16).padStart(32, '0'), 'hex');
}

function toNumericId(uuidStr, uhid) {
  if (uhid === 'MUM2026000001') return 1;
  const hex = String(uuidStr || '').replace(/-/g, '').slice(0, 8);
  const n = parseInt(hex || '1', 16);
  return (Number.isFinite(n) ? (n % 900000000) : 1000) + 1000;
}

function istDateOffset(daysOffset) {
  const target = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

function istDateTimeOffset(daysOffset, hour = 10, minute = 30) {
  return `${istDateOffset(daysOffset)} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

const FEATURES = [
  'PATIENTS', 'APPOINTMENTS', 'PUBLIC_PORTAL', 'EMR', 'EMERGENCY', 'IPD', 'OT', 'ICU',
  'LAB', 'RADIOLOGY', 'PHARMACY', 'BILLING', 'INSURANCE', 'INVENTORY', 'HR_ATTENDANCE', 'REPORTS',
  'AI_TOOLS', 'MFA_ENFORCEMENT',
];

const ROLES = [
  { slug: 'OWNER', name: 'Hospital Owner', desc: 'Owners, directors — Revenue, expenses, performance, alerts' },
  { slug: 'MEDICAL_DIRECTOR', name: 'Medical Superintendent', desc: 'Medical leadership — Clinical quality and safety' },
  { slug: 'HOSPITAL_ADMIN', name: 'Hospital Admin', desc: 'Administrators — Entire hospital operations' },
  { slug: 'RECEPTIONIST', name: 'Reception', desc: 'Front desk — Registration, appointments, tokens' },
  { slug: 'DOCTOR', name: 'Doctor', desc: 'Physicians and consultants — Consultation, orders, records' },
  { slug: 'NURSE', name: 'Nurse', desc: 'Nursing staff — Ward care, medicines, monitoring' },
  { slug: 'EMERGENCY', name: 'Emergency', desc: 'Emergency staff — Triage and rapid clinical documentation' },
  { slug: 'OT_COORDINATOR', name: 'OT', desc: 'Surgeons and OT staff — Scheduling, readiness and records' },
  { slug: 'ICU_STAFF', name: 'ICU', desc: 'Critical-care staff — Monitoring and critical-care documentation' },
  { slug: 'PHARMACIST', name: 'Pharmacy', desc: 'Pharmacists — Dispensing, inventory and billing' },
  { slug: 'LAB_TECH', name: 'Laboratory', desc: 'Technicians and pathologists — Samples and results' },
  { slug: 'RADIOLOGIST', name: 'Radiology', desc: 'Radiologists and technicians — Imaging and reporting' },
];

const DEPARTMENTS = [
  {
    code: 'CARD',
    name: 'Cardiology',
    type: 'OPD',
    summary: 'Preventive cardiology, ECG, echocardiography, and hypertension clinics.',
    iconKey: 'HeartPulse',
  },
  {
    code: 'GENMED',
    name: 'General Medicine',
    type: 'OPD',
    summary: 'Primary outpatient care, diabetes management, and preventive health checkups.',
    iconKey: 'Stethoscope',
  },
];

const DOCTORS = [
  {
    username: 'dr_rohan_deshmukh',
    empCode: 'CC-DOC-01',
    fullName: 'Dr. Rohan Deshmukh',
    email: 'rohan.deshmukh@citycare-demo.example.com',
    phone: '+910000022011',
    deptCode: 'CARD',
    designation: 'Senior Consultant Cardiologist',
    specialization: 'Cardiology',
    qualification: 'MD, DM (Cardiology)',
    experienceYears: 14,
    clinicalFocus: 'Hypertension, preventive heart screening, and echocardiography.',
    languagesSpoken: 'English, Kannada, Hindi, Marathi',
    timings: [1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startTime: '09:30:00',
      endTime: '13:30:00',
      label: 'Morning OPD',
      avgMinutes: 12,
    })),
  },
  {
    username: 'dr_sneha_kulkarni',
    empCode: 'CC-DOC-02',
    fullName: 'Dr. Sneha Kulkarni',
    email: 'sneha.kulkarni@citycare-demo.example.com',
    phone: '+910000022012',
    deptCode: 'GENMED',
    designation: 'Consultant Physician',
    specialization: 'Internal Medicine',
    qualification: 'MBBS, MD (General Medicine)',
    experienceYears: 10,
    clinicalFocus: 'Diabetes care, metabolic wellness, and acute febrile illness.',
    languagesSpoken: 'English, Kannada, Hindi',
    timings: [1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startTime: '16:00:00',
      endTime: '19:30:00',
      label: 'Evening OPD',
      avgMinutes: 10,
    })),
  },
];

const PATIENTS = [
  {
    uhid: 'CCB2026000001',
    firstName: 'Aarav',
    lastName: 'Nair',
    dob: '1986-04-12',
    gender: 'MALE',
    bloodGroup: 'O+',
    phone: '+910000022101',
    email: 'aarav.nair@citycare-demo.example.com',
  },
  {
    uhid: 'CCB2026000002',
    firstName: 'Diya',
    lastName: 'Deshpande',
    dob: '1992-09-23',
    gender: 'FEMALE',
    bloodGroup: 'A+',
    phone: '+910000022102',
    email: 'diya.deshpande@citycare-demo.example.com',
  },
  {
    uhid: 'CCB2026000003',
    firstName: 'Kabir',
    lastName: 'Rao',
    dob: '1978-01-19',
    gender: 'MALE',
    bloodGroup: 'B+',
    phone: '+910000022103',
    email: 'kabir.rao@citycare-demo.example.com',
  },
  {
    uhid: 'CCB2026000004',
    firstName: 'Meera',
    lastName: 'Iyer',
    dob: '1997-07-05',
    gender: 'FEMALE',
    bloodGroup: 'AB+',
    phone: '+910000022104',
    email: 'meera.iyer@citycare-demo.example.com',
  },
];

async function upsertUser({ conn, tenantId, branchId, deptId, roleId, empId, fullName, email, phone, username, passwordHash }) {
  const [existing] = await conn.query(
    `SELECT id FROM ${DB}.users WHERE tenant_id = ? AND username = ? AND deleted_at IS NULL LIMIT 1`,
    [tenantId, username],
  );
  let userId;
  if (existing.length > 0) {
    userId = Number(existing[0].id);
    await conn.query(
      `UPDATE ${DB}.users
       SET branch_id = ?, department_id = ?, employee_id = ?, full_name = ?, email = ?, phone = ?,
           password_hash = ?, status = 'ACTIVE', mfa_enabled = 0, updated_at = NOW()
       WHERE id = ? AND tenant_id = ?`,
      [branchId, deptId, empId, fullName, email, phone, passwordHash, userId, tenantId],
    );
  } else {
    const [ins] = await conn.query(
      `INSERT INTO ${DB}.users
        (uuid, tenant_id, branch_id, department_id, employee_id, full_name, email, phone, username, password_hash, mfa_enabled, status, password_changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', NOW())`,
      [uuidFromTag(`citycare-user-${username}`), tenantId, branchId, deptId, empId, fullName, email, phone, username, passwordHash],
    );
    userId = Number(ins.insertId);
  }
  await conn.query(
    `INSERT IGNORE INTO ${DB}.user_roles (user_id, role_id, granted_by) VALUES (?, ?, ?)`,
    [userId, roleId, userId],
  );
  return userId;
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data when NODE_ENV=production.');
  }

  loadDotEnv();
  const mysqlPassword = process.env.MYSQL_PASSWORD;
  const seedPassword = process.env.SEED_DEMO_PASSWORD;
  if (!mysqlPassword) {
    throw new Error('MYSQL_PASSWORD is required (set in environment).');
  }
  if (!seedPassword) {
    throw new Error('SEED_DEMO_PASSWORD is required (set in environment; never hardcoded).');
  }

  const passwordHash = bcrypt.hashSync(seedPassword, 12);
  const useSsl = /^(1|true|yes|required)$/i.test(String(process.env.MYSQL_SSL || '').trim());

  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: mysqlPassword,
    ...(useSsl ? { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
    multipleStatements: false,
  });

  try {
    // ── 1. Tenant (CityCare Demo Hospital, id=30003) ────────────────────────
    const [bySlug] = await conn.query(
      `SELECT id FROM ${DB}.tenants WHERE slug = ? AND deleted_at IS NULL LIMIT 1`,
      [HOSPITAL_SLUG],
    );

    let tenantId;
    if (bySlug.length > 0) {
      tenantId = Number(bySlug[0].id);
      if (tenantId === 1 || tenantId === 30002) {
        throw new Error(`Refusing to touch reserved tenant id=${tenantId}.`);
      }
    } else {
      const [byId] = await conn.query(
        `SELECT id, slug FROM ${DB}.tenants WHERE id = ? LIMIT 1`,
        [TENANT_ID],
      );
      if (byId.length > 0 && byId[0].slug !== HOSPITAL_SLUG) {
        throw new Error(`Tenant id=${TENANT_ID} is already occupied by slug='${byId[0].slug}'.`);
      }
      await conn.query(
        `INSERT INTO ${DB}.tenants
          (id, uuid, name, slug, plan, status, contact_email, contact_phone, address, country_code, timezone, queue_mode, queue_opening_minutes_before, is_demo, demo_ignore_session_hours, tagline, about_text)
         VALUES (?, ?, ?, ?, 'ENTERPRISE', 'ACTIVE', ?, ?, ?, 'IN', 'Asia/Kolkata', 1, 60, 1, 1, ?, ?)`,
        [
          TENANT_ID,
          uuidFromTag('citycare-tenant-30003'),
          HOSPITAL_NAME,
          HOSPITAL_SLUG,
          'info@citycare-demo.example.com',
          '+910000022000',
          '42 Residency Road, Bengaluru, Karnataka 560025',
          'Fictional multi-specialty outpatient & diagnostics center for multi-tenant isolation testing.',
          'CityCare Demo Hospital is a secondary fictional demo hospital tenant (ID 30003) isolated from Aarogya Demo and ZAQSA Demo.',
        ],
      );
      tenantId = TENANT_ID;
    }

    await conn.query(
      `UPDATE ${DB}.tenants
       SET name = ?, status = 'ACTIVE', is_demo = 1, demo_ignore_session_hours = 1, queue_mode = 1
       WHERE id = ? AND slug = ? AND id NOT IN (1, 30002)`,
      [HOSPITAL_NAME, tenantId, HOSPITAL_SLUG],
    );

    const [subRows] = await conn.query(
      `SELECT id FROM ${DB}.tenant_subscriptions WHERE tenant_id = ? LIMIT 1`,
      [tenantId],
    );
    if (subRows.length === 0) {
      await conn.query(
        `INSERT INTO ${DB}.tenant_subscriptions
          (tenant_id, plan_code, subscription_status, billing_cycle, monthly_price_inr, max_branches, max_users, starts_at, expires_at, updated_by, updated_at)
         VALUES (?, 'ENTERPRISE', 'ACTIVE', 'ANNUAL', 49999.00, 25, 500, NOW(), DATE_ADD(NOW(), INTERVAL 1 YEAR), 'SEED_SECOND_DEMO', NOW())`,
        [tenantId],
      );
    }

    for (const key of FEATURES) {
      await conn.query(
        `INSERT IGNORE INTO ${DB}.tenant_features (tenant_id, feature_key, enabled, updated_at) VALUES (?, ?, 1, NOW())`,
        [tenantId, key],
      );
    }

    // ── 2. Roles ────────────────────────────────────────────────────────────
    for (const r of ROLES) {
      await conn.query(
        `INSERT IGNORE INTO ${DB}.roles (tenant_id, name, slug, description, is_system)
         VALUES (?, ?, ?, ?, 1)`,
        [tenantId, r.name, r.slug, r.desc],
      );
    }
    const [roleRows] = await conn.query(
      `SELECT id, slug FROM ${DB}.roles WHERE tenant_id = ?`,
      [tenantId],
    );
    const roleMap = new Map(roleRows.map((r) => [r.slug, Number(r.id)]));

    // ── 3. 1 Branch + Stock Location ────────────────────────────────────────
    const branchUuid = uuidFromTag('citycare-branch-BLR');
    await conn.query(
      `INSERT IGNORE INTO ${DB}.branches
        (uuid, tenant_id, name, code, address, city, state, pincode, phone, email, bed_capacity, is_active)
       VALUES (?, ?, 'CityCare Bengaluru Main', 'BLR', '42 Residency Road', 'Bengaluru', 'Karnataka', '560025', '+910000022001', 'blr@citycare-demo.example.com', 60, 1)`,
      [branchUuid, tenantId],
    );
    const [[branchRow]] = await conn.query(
      `SELECT id FROM ${DB}.branches WHERE tenant_id = ? AND code = 'BLR' LIMIT 1`,
      [tenantId],
    );
    const branchId = Number(branchRow.id);

    const [locRows] = await conn.query(
      `SELECT id FROM ${DB}.stock_locations WHERE branch_id = ? AND is_active = 1 LIMIT 1`,
      [branchId],
    );
    if (locRows.length === 0) {
      await conn.query(
        `INSERT INTO ${DB}.stock_locations (branch_id, name, type, is_active) VALUES (?, 'CityCare Bengaluru Main — Main Pharmacy', 'MAIN_PHARMACY', 1)`,
        [branchId],
      );
    }

    // ── 4. 2 Departments ────────────────────────────────────────────────────
    const deptMap = new Map();
    for (const d of DEPARTMENTS) {
      await conn.query(
        `INSERT IGNORE INTO ${DB}.departments (uuid, branch_id, name, code, type, is_active, summary, icon_key)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [uuidFromTag(`citycare-dept-${d.code}`), branchId, d.name, d.code, d.type, d.summary, d.iconKey],
      );
      const [[dRow]] = await conn.query(
        `SELECT id FROM ${DB}.departments WHERE branch_id = ? AND code = ? LIMIT 1`,
        [branchId, d.code],
      );
      deptMap.set(d.code, Number(dRow.id));
    }

    // ── 5. Admin, Receptionist, and 2 Doctors + OPD Timings ─────────────────
    const adminId = await upsertUser({
      conn,
      tenantId,
      branchId,
      deptId: null,
      roleId: roleMap.get('HOSPITAL_ADMIN'),
      empId: 'CC-ADM-01',
      fullName: 'Vikram Hegde (CityCare Admin)',
      email: 'admin@citycare-demo.example.com',
      phone: '+910000022001',
      username: 'admin_citycare',
      passwordHash,
    });

    await upsertUser({
      conn,
      tenantId,
      branchId,
      deptId: deptMap.get('GENMED'),
      roleId: roleMap.get('RECEPTIONIST'),
      empId: 'CC-REC-01',
      fullName: 'Kavya Shetty',
      email: 'reception@citycare-demo.example.com',
      phone: '+910000022002',
      username: 'reception_citycare',
      passwordHash,
    });

    const doctorIds = {};
    for (const doc of DOCTORS) {
      const deptId = deptMap.get(doc.deptCode);
      const docUserId = await upsertUser({
        conn,
        tenantId,
        branchId,
        deptId,
        roleId: roleMap.get('DOCTOR'),
        empId: doc.empCode,
        fullName: doc.fullName,
        email: doc.email,
        phone: doc.phone,
        username: doc.username,
        passwordHash,
      });
      doctorIds[doc.username] = { id: docUserId, deptId };

      await conn.query(
        `INSERT INTO ${DB}.staff_profiles
          (uuid, user_id, tenant_id, employee_code, designation, department_id, employment_type, join_date,
           registration_number, specialization, qualification, experience_years, clinical_focus, languages_spoken, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 'CONSULTANT', '2024-02-01', ?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           designation = VALUES(designation),
           department_id = VALUES(department_id),
           specialization = VALUES(specialization),
           qualification = VALUES(qualification),
           experience_years = VALUES(experience_years),
           clinical_focus = VALUES(clinical_focus),
           languages_spoken = VALUES(languages_spoken),
           is_active = 1`,
        [
          uuidFromTag(`citycare-staff-${doc.empCode}`),
          docUserId,
          tenantId,
          doc.empCode,
          doc.designation,
          deptId,
          `KMC-${doc.empCode}`,
          doc.specialization,
          doc.qualification,
          doc.experienceYears,
          doc.clinicalFocus,
          doc.languagesSpoken,
        ],
      );

      const [[tCnt]] = await conn.query(
        `SELECT COUNT(*) AS cnt FROM ${DB}.doctor_opd_timings WHERE tenant_id = ? AND doctor_id = ? AND active = 1`,
        [String(tenantId), docUserId],
      );
      if (Number(tCnt.cnt) === 0) {
        for (const t of doc.timings) {
          await conn.query(
            `INSERT INTO ${DB}.doctor_opd_timings
              (tenant_id, doctor_id, department_id, branch_id, weekday, start_time, end_time, label, max_tokens, avg_minutes, active, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 20, ?, 1, 'admin_citycare')`,
            [String(tenantId), docUserId, deptId, String(branchId), t.weekday, t.startTime, t.endTime, t.label, t.avgMinutes],
          );
        }
      }
    }

    // ── 6. 4 Patients (distinct CCB2026... UHIDs and +910000022101..04) ──────
    const patientMap = {};
    for (const pt of PATIENTS) {
      const ptUuid = uuidFromTag(`citycare-patient-${pt.uhid}`);
      await conn.query(
        `INSERT IGNORE INTO ${DB}.patients
          (id, is_abha_verified, is_age_estimated, allergy_status, blood_group, is_blood_group_verified,
           branch_id, city, country, created_at, created_by, date_of_birth, is_deceased, email,
           first_name, gender, last_name, phone, is_phone_unavailable, preferred_language, state,
           status, is_temporary_emergency, tenant_id, uhid, updated_at, updated_by, version, is_vip)
         VALUES (?, 0, 0, 'NONE_KNOWN', ?, 1, ?, 'Bengaluru', 'India', NOW(6), 'admin_citycare', ?, 0, ?, ?, ?, ?, ?, 0, 'English', 'Karnataka', 'ACTIVE', 0, ?, ?, NOW(6), 'admin_citycare', 0, 0)`,
        [
          ptUuid, pt.bloodGroup, String(branchId), pt.dob, pt.email,
          pt.firstName, pt.gender, pt.lastName, pt.phone, String(tenantId), pt.uhid,
        ],
      );
      const [[pRow]] = await conn.query(
        `SELECT id, uhid, phone FROM ${DB}.patients WHERE tenant_id = ? AND uhid = ? LIMIT 1`,
        [String(tenantId), pt.uhid],
      );
      patientMap[pt.uhid] = {
        id: pRow.id,
        uhid: pRow.uhid,
        phone: pRow.phone,
        numId: toNumericId(pRow.id, pRow.uhid),
      };
    }

    // ── 7. 3 Encounters (Visits) + Vitals + Diagnoses + Notes + Rx ──────────
    const docCard = doctorIds['dr_rohan_deshmukh'];
    const docMed = doctorIds['dr_sneha_kulkarni'];
    const encounterSpecs = [
      {
        tag: 'citycare-enc-1',
        pt: patientMap['CCB2026000001'],
        doc: docCard,
        daysAgo: -5,
        complaint: 'Routine blood pressure and cholesterol follow-up',
        icd10: 'I10',
        diag: 'Essential (primary) hypertension',
        plan: 'Low-salt diet, morning walk 30 mins, repeat lipid panel in 8 weeks.',
        drug: 'Telmisartan',
        generic: 'Telmisartan',
        dose: 40,
        unit: 'mg',
        freq: 'OD',
      },
      {
        tag: 'citycare-enc-2',
        pt: patientMap['CCB2026000002'],
        doc: docMed,
        daysAgo: -3,
        complaint: 'Fatigue and fasting glucose review',
        icd10: 'E11.9',
        diag: 'Type 2 diabetes mellitus without complications',
        plan: 'Balanced carbohydrate intake, brisk walking, HbA1c review.',
        drug: 'Metformin',
        generic: 'Metformin Hydrochloride',
        dose: 500,
        unit: 'mg',
        freq: 'BD',
      },
      {
        tag: 'citycare-enc-3',
        pt: patientMap['CCB2026000003'],
        doc: docCard,
        daysAgo: -1,
        complaint: 'Mild seasonal dry cough and chest check',
        icd10: 'J06.9',
        diag: 'Acute upper respiratory infection, unspecified',
        plan: 'Warm hydration, steam inhalation, follow up if fever persists.',
        drug: 'Levocetirizine',
        generic: 'Levocetirizine Dihydrochloride',
        dose: 5,
        unit: 'mg',
        freq: 'HS',
      },
    ];

    const encounterRecords = [];
    for (let idx = 0; idx < encounterSpecs.length; idx += 1) {
      const es = encounterSpecs[idx];
      const encUuid = uuidFromTag(es.tag);
      const encBin = uuidToBin(encUuid);
      const ptBin = uuidToBin(es.pt.id);
      const docBin = longToUuidBuf(es.doc.id);
      const openedAt = istDateTimeOffset(es.daysAgo, 10 + idx, 15);
      const closedAt = istDateTimeOffset(es.daysAgo, 10 + idx, 35);

      await conn.query(
        `INSERT IGNORE INTO ${DB}.encounters
          (id, attending_doctor_id, branch_id, chief_complaint, closed_at, closed_by, created_at, department_id, encounter_type, opened_at, patient_id, status, tenant_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPD', ?, ?, 'CLOSED', ?, ?)`,
        [encBin, docBin, String(branchId), es.complaint, closedAt, docBin, openedAt, String(es.doc.deptId), openedAt, ptBin, String(tenantId), closedAt],
      );

      await conn.query(
        `INSERT IGNORE INTO ${DB}.vitals
          (id, blood_glucose_mg_dl, created_at, diastolic_bp, encounter_id, heart_rate_bpm, height_cm, is_critical, pain_score, patient_id, recorded_at, recorded_by, respiratory_rate, spo2_percent, systolic_bp, temperature_c, tenant_id, weight_kg)
         VALUES (?, 104, ?, 80, ?, 76, 168.0, 0, 1, ?, ?, ?, 16, 98, 126, 36.7, ?, 70.0)`,
        [uuidToBin(uuidFromTag(`${es.tag}-vit`)), openedAt, encBin, ptBin, openedAt, docBin, String(tenantId)],
      );

      await conn.query(
        `INSERT IGNORE INTO ${DB}.clinical_notes
          (id, assessment, author_id, content, created_at, encounter_id, is_current, is_signed, note_group_id, note_type, objective, plan, signed_at, signed_by, subjective, tenant_id, version)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, 'CONSULTATION', 'Vitals stable, systemic exam unremarkable.', ?, ?, ?, ?, ?, 1)`,
        [
          uuidToBin(uuidFromTag(`${es.tag}-note`)),
          es.diag,
          docBin,
          `${es.complaint}. ${es.diag}. Plan: ${es.plan}`,
          openedAt,
          encBin,
          uuidToBin(uuidFromTag(`${es.tag}-ngrp`)),
          es.plan,
          closedAt,
          docBin,
          es.complaint,
          String(tenantId),
        ],
      );

      await conn.query(
        `INSERT IGNORE INTO ${DB}.diagnoses
          (id, created_at, description, diagnosed_at, diagnosed_by, diagnosis_type, encounter_id, icd10_code, is_primary, notes, patient_id, tenant_id)
         VALUES (?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, 1, ?, ?, ?)`,
        [uuidToBin(uuidFromTag(`${es.tag}-diag`)), openedAt, es.diag, openedAt, docBin, encBin, es.icd10, es.plan, ptBin, String(tenantId)],
      );

      await conn.query(
        `INSERT IGNORE INTO ${DB}.medication_orders
          (id, created_at, dose, dose_unit, drug_name, duration_days, encounter_id, frequency, generic_name, instructions, ordered_at, ordered_by, patient_id, quantity, route, start_date, status, tenant_id, updated_at)
         VALUES (?, ?, ?, ?, ?, 15, ?, ?, ?, ?, ?, ?, ?, 15, 'ORAL', ?, 'ACTIVE', ?, ?)`,
        [
          uuidToBin(uuidFromTag(`${es.tag}-med`)),
          openedAt,
          es.dose,
          es.unit,
          es.drug,
          encBin,
          es.freq,
          es.generic,
          es.plan,
          openedAt,
          docBin,
          ptBin,
          istDateOffset(es.daysAgo),
          String(tenantId),
          openedAt,
        ],
      );

      encounterRecords.push({ encBin, ptBin, pt: es.pt, openedAt, index: idx + 1 });
    }

    // ── 8. 2 Lab Orders with RELEASED Results ───────────────────────────────
    const labTests = [
      { code: 'CC_LIPID', name: 'Fasting Lipid Profile', cat: 'BIOCHEMISTRY', spec: 'Serum', range: '< 200', unit: 'mg/dL', price: 650.00 },
      { code: 'CC_HBA1C', name: 'Glycated Haemoglobin (HbA1c)', cat: 'BIOCHEMISTRY', spec: 'Whole Blood EDTA', range: '< 5.7', unit: '%', price: 550.00 },
    ];
    const testIdByCode = {};
    for (const lt of labTests) {
      await conn.query(
        `INSERT IGNORE INTO ${DB}.lab_tests_master
          (tenant_id, name, code, category, specimen_type, normal_range, unit, tat_hours, price, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 6, ?, 1)`,
        [tenantId, lt.name, lt.code, lt.cat, lt.spec, lt.range, lt.unit, lt.price],
      );
      const [[tRow]] = await conn.query(
        `SELECT id FROM ${DB}.lab_tests_master WHERE tenant_id = ? AND code = ? LIMIT 1`,
        [tenantId, lt.code],
      );
      testIdByCode[lt.code] = Number(tRow.id);
    }

    const labSpecs = [
      {
        uuid: uuidFromTag('citycare-lab-1'),
        pt: patientMap['CCB2026000001'],
        encNumId: 300031,
        testCode: 'CC_LIPID',
        barcode: `CCB${tenantId}1001`,
        specimen: 'Serum',
        orderedAt: istDateTimeOffset(-5, 10, 45),
        collectedAt: istDateTimeOffset(-5, 11, 30),
        param: 'Total Cholesterol',
        val: '188',
        unit: 'mg/dL',
        range: '< 200',
        abn: 0,
      },
      {
        uuid: uuidFromTag('citycare-lab-2'),
        pt: patientMap['CCB2026000002'],
        encNumId: 300032,
        testCode: 'CC_HBA1C',
        barcode: `CCB${tenantId}1002`,
        specimen: 'Whole Blood EDTA',
        orderedAt: istDateTimeOffset(-3, 11, 45),
        collectedAt: istDateTimeOffset(-3, 12, 30),
        param: 'HbA1c (NGSP)',
        val: '6.8',
        unit: '%',
        range: '< 5.7',
        abn: 1,
      },
    ];

    for (const ls of labSpecs) {
      const [existingLab] = await conn.query(
        `SELECT id FROM ${DB}.lab_orders WHERE uuid = ? AND tenant_id = ? LIMIT 1`,
        [ls.uuid, tenantId],
      );
      if (existingLab.length === 0) {
        const [insLab] = await conn.query(
          `INSERT INTO ${DB}.lab_orders
            (uuid, encounter_id, patient_id, test_id, priority, status, ordered_by, ordered_at, collection_time, barcode, specimen, clinical_info, tenant_id)
           VALUES (?, ?, ?, ?, 'ROUTINE', 'RELEASED', ?, ?, ?, ?, ?, 'CityCare OPD diagnostic workup', ?)`,
          [ls.uuid, ls.encNumId, ls.pt.numId, testIdByCode[ls.testCode], docCard.id, ls.orderedAt, ls.collectedAt, ls.barcode, ls.specimen, tenantId],
        );
        await conn.query(
          `INSERT INTO ${DB}.lab_results
            (order_id, parameter_name, result_value, unit, normal_range, is_abnormal, is_critical, entered_by, entered_at, verified_by, verified_at, approved_by, approved_at, is_latest, released_at, released_by, tenant_id, version)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1)`,
          [
            insLab.insertId, ls.param, ls.val, ls.unit, ls.range, ls.abn,
            docMed.id, ls.collectedAt, docMed.id, ls.collectedAt, docCard.id, ls.collectedAt, ls.collectedAt, docCard.id, tenantId,
          ],
        );
      }
    }

    // ── 9. 2 Radiology Orders with RELEASED Signed Reports ──────────────────
    const radSpecs = [
      {
        uuid: uuidFromTag('citycare-rad-1'),
        pt: patientMap['CCB2026000001'],
        encNumId: 300031,
        modality: 'ECHO',
        study: '2D Transthoracic Echocardiogram',
        ind: 'Hypertension cardiac baseline evaluation',
        acc: 'RAD-CCB-101',
        orderedAt: istDateTimeOffset(-5, 11, 0),
        acquiredAt: istDateTimeOffset(-5, 13, 0),
        findings: 'Normal left ventricular size and systolic function; LVEF 62%; no pericardial effusion.',
        imp: 'Normal 2D echocardiogram.',
        rec: 'Continue current antihypertensive therapy.',
      },
      {
        uuid: uuidFromTag('citycare-rad-2'),
        pt: patientMap['CCB2026000003'],
        encNumId: 300033,
        modality: 'X_RAY',
        study: 'Chest Radiograph PA View',
        ind: 'Evaluate dry cough',
        acc: 'RAD-CCB-102',
        orderedAt: istDateTimeOffset(-1, 12, 30),
        acquiredAt: istDateTimeOffset(-1, 14, 0),
        findings: 'Clear bilateral lung fields and costophrenic angles. Normal cardiothoracic silhouette.',
        imp: 'Normal chest radiograph.',
        rec: 'Correlate clinically.',
      },
    ];

    for (const rs of radSpecs) {
      const [existingRad] = await conn.query(
        `SELECT id FROM ${DB}.radiology_orders WHERE uuid = ? AND tenant_id = ? LIMIT 1`,
        [rs.uuid, tenantId],
      );
      if (existingRad.length === 0) {
        const [insRad] = await conn.query(
          `INSERT INTO ${DB}.radiology_orders
            (uuid, encounter_id, patient_id, modality, study_description, indication, priority, status, accession_number, scheduled_at, acquired_at, ordered_by, ordered_at, radiologist_id, tenant_id)
           VALUES (?, ?, ?, ?, ?, ?, 'ROUTINE', 'RELEASED', ?, ?, ?, ?, ?, ?, ?)`,
          [rs.uuid, rs.encNumId, rs.pt.numId, rs.modality, rs.study, rs.ind, rs.acc, rs.orderedAt, rs.acquiredAt, docCard.id, rs.orderedAt, docCard.id, tenantId],
        );
        await conn.query(
          `INSERT INTO ${DB}.radiology_reports
            (order_id, findings, impression, recommendations, version, is_current, reported_by, reported_at, signed_by, signed_at)
           VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`,
          [insRad.insertId, rs.findings, rs.imp, rs.rec, docCard.id, rs.acquiredAt, docCard.id, rs.acquiredAt],
        );
      }
    }

    // ── 10. 3 Invoices spread across the patients ───────────────────────────
    const tenantBin = longToUuidBuf(tenantId);
    const branchUuidBin = longToUuidBuf(branchId);
    const adminUserBin = longToUuidBuf(adminId);

    const tariffs = [
      { tag: 'opd', code: 'CC-CONS-OPD', name: 'CityCare Specialist OPD Consultation', cat: 'CONSULTATION', price: 700.00 },
      { tag: 'diag', code: 'CC-DIAG-PKG', name: 'CityCare Diagnostic Bundle', cat: 'LAB', price: 1500.00 },
    ];
    for (const tf of tariffs) {
      await conn.query(
        `INSERT IGNORE INTO ${DB}.tariffs
          (id, active, base_price, branch_id, category, created_at, currency, effective_from, payer_type, service_code, service_name, tax_percent, tenant_id, updated_at)
         VALUES (?, 1, ?, ?, ?, NOW(), 'INR', '2026-01-01', 'SELF_PAY', ?, ?, 0.00, ?, NOW())`,
        [uuidToBin(uuidFromTag(`citycare-tariff-${tf.tag}`)), tf.price, branchUuidBin, tf.cat, tf.code, tf.name, tenantBin],
      );
    }

    const invoiceSpecs = [
      { enc: encounterRecords[0], invType: 'OPD', gross: 700.00, paid: 700.00, status: 'PAID', method: 'UPI' },
      { enc: encounterRecords[1], invType: 'DIAGNOSTIC', gross: 1500.00, paid: 750.00, status: 'PARTIALLY_PAID', method: 'CARD' },
      { enc: encounterRecords[2], invType: 'OPD', gross: 700.00, paid: 0.00, status: 'ISSUED', method: 'CASH' },
    ];

    for (let i = 0; i < invoiceSpecs.length; i += 1) {
      const iv = invoiceSpecs[i];
      const invUuid = uuidFromTag(`citycare-inv-${i + 1}`);
      const invBin = uuidToBin(invUuid);
      const due = iv.gross - iv.paid;
      const invNumber = `CC-INV-2026-${String(i + 1).padStart(4, '0')}`;

      await conn.query(
        `INSERT IGNORE INTO ${DB}.invoices
          (id, balance_due, branch_id, clinical_closed, created_at, created_by, currency, discount_amount, encounter_id, financial_closed, gross_amount, invoice_number, invoice_type, issued_at, net_amount, paid_amount, patient_id, payer_type, status, tax_amount, tenant_id, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, 'INR', 0.00, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SELF_PAY', ?, 0.00, ?, ?)`,
        [
          invBin, due, branchUuidBin, iv.enc.openedAt, adminUserBin, iv.enc.encBin,
          due === 0 ? 1 : 0, iv.gross, invNumber, iv.invType, iv.enc.openedAt,
          iv.gross, iv.paid, iv.enc.ptBin, iv.status, tenantBin, iv.enc.openedAt,
        ],
      );

      await conn.query(
        `INSERT IGNORE INTO ${DB}.encounter_charges
          (id, billed, branch_id, category, created_at, discount_amount, discount_percent, encounter_id, invoice_id, net_amount, patient_id, posted_by, quantity, service_code, service_name, tax_amount, tenant_id, unit_price, updated_at)
         VALUES (?, 1, ?, ?, ?, 0.00, 0.00, ?, ?, ?, ?, ?, 1, ?, ?, 0.00, ?, ?, ?)`,
        [
          uuidToBin(uuidFromTag(`citycare-chg-${i + 1}`)),
          branchUuidBin,
          iv.invType === 'DIAGNOSTIC' ? 'LAB' : 'CONSULTATION',
          iv.enc.openedAt,
          iv.enc.encBin,
          invBin,
          iv.gross,
          iv.enc.ptBin,
          adminUserBin,
          iv.invType === 'DIAGNOSTIC' ? 'CC-DIAG-PKG' : 'CC-CONS-OPD',
          iv.invType === 'DIAGNOSTIC' ? 'CityCare Diagnostic Bundle' : 'CityCare Specialist OPD Consultation',
          tenantBin,
          iv.gross,
          iv.enc.openedAt,
        ],
      );

      if (iv.paid > 0) {
        await conn.query(
          `INSERT IGNORE INTO ${DB}.payments
            (id, amount, branch_id, created_at, idempotency_key, invoice_id, notes, patient_id, payment_method, reference_number, is_refund, received_by, status, tenant_id)
           VALUES (?, ?, ?, ?, ?, ?, 'CityCare demo settlement', ?, ?, ?, 0, ?, 'COMPLETED', ?)`,
          [
            uuidToBin(uuidFromTag(`citycare-pay-${i + 1}`)),
            iv.paid,
            branchUuidBin,
            iv.enc.openedAt,
            `seed-pay-${tenantId}-${i + 1}`,
            invBin,
            iv.enc.ptBin,
            iv.method,
            `REF-CC-${202600 + i + 1}`,
            adminUserBin,
            tenantBin,
          ],
        );
      }
    }

    const [[summary]] = await conn.query(
      `SELECT
         (SELECT COUNT(*) FROM ${DB}.branches WHERE tenant_id = ? AND is_active = 1) AS branches,
         (SELECT COUNT(*) FROM ${DB}.departments d JOIN ${DB}.branches b ON b.id = d.branch_id WHERE b.tenant_id = ? AND d.is_active = 1) AS departments,
         (SELECT COUNT(*) FROM ${DB}.users WHERE tenant_id = ? AND deleted_at IS NULL) AS users,
         (SELECT COUNT(*) FROM ${DB}.patients WHERE tenant_id = ?) AS patients,
         (SELECT COUNT(*) FROM ${DB}.encounters WHERE tenant_id = ?) AS encounters,
         (SELECT COUNT(*) FROM ${DB}.lab_orders WHERE tenant_id = ? AND status = 'RELEASED') AS labReleased,
         (SELECT COUNT(*) FROM ${DB}.radiology_orders WHERE tenant_id = ? AND status = 'RELEASED') AS radReleased,
         (SELECT COUNT(*) FROM ${DB}.invoices WHERE tenant_id = ?) AS invoices`,
      [tenantId, tenantId, tenantId, String(tenantId), String(tenantId), tenantId, tenantId, tenantBin],
    );

    console.log(`Seeded ${HOSPITAL_NAME} (slug=${HOSPITAL_SLUG}, tenantId=${tenantId})`);
    console.log(
      `Counts: branches=${summary.branches}, departments=${summary.departments}, users=${summary.users}, ` +
      `patients=${summary.patients}, encounters=${summary.encounters}, labReleased=${summary.labReleased}, ` +
      `radReleased=${summary.radReleased}, invoices=${summary.invoices}`,
    );
    console.log(`Sample CityCare Patients: ${PATIENTS.map((p) => `${p.uhid}/${p.phone}`).join(', ')}`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
