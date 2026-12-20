#!/usr/bin/env node
/**
 * Idempotent seed + backfill script for Test Appointments (MVP).
 *
 * 1. Seeds 9 test_catalog entries (CBC, Lipid Profile, HbA1c, Urine Routine,
 *    Kidney Function Test, Liver Function Test, Thyroid Profile, Full Body Checkup,
 *    Chest X-Ray) for BOTH Aarogya Demo (30002) and CityCare Demo (30003).
 * 2. Backfills DOCTOR_REFERRAL rows in test_bookings for existing seeded lab_orders
 *    and radiology_orders ONLY in demo tenants 30002 and 30003.
 *
 * Safe to run multiple times (creates zero duplicates). Takes MYSQL_PASSWORD
 * from environment (never hardcoded or printed).
 */
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';

const DEMO_TENANT_IDS = [30002, 30003];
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

function toNumericId(uuidStr, uhid) {
  if (uhid === 'MUM2026000001') return 1;
  const hex = String(uuidStr || '').replace(/-/g, '').slice(0, 8);
  const n = parseInt(hex || '1', 16);
  return (Number.isFinite(n) ? (n % 900000000) : 1000) + 1000;
}

function toDateIso(val) {
  if (!val) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) {
    return String(val).slice(0, 10);
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

const CATALOG_TEMPLATES = [
  {
    name: 'Complete Blood Count (CBC)',
    category: 'BLOOD',
    department: 'LAB',
    price: 450.00,
    preparationInstructions: 'No fasting required. Stay well hydrated before sample collection.',
    matchTerms: ['cbc', 'complete blood count'],
    modality: null,
  },
  {
    name: 'Lipid Profile',
    category: 'BLOOD',
    department: 'LAB',
    price: 750.00,
    preparationInstructions: '8–12 hours overnight fasting required. Only plain water is permitted.',
    matchTerms: ['lipid'],
    modality: null,
  },
  {
    name: 'HbA1c (Fasting)',
    category: 'BLOOD',
    department: 'LAB',
    price: 600.00,
    preparationInstructions: '8 hours fasting recommended; avoid sugary drinks or breakfast before test.',
    matchTerms: ['hba1c', 'haemoglobin'],
    modality: null,
  },
  {
    name: 'Urine Routine & Microscopy',
    category: 'URINE',
    department: 'LAB',
    price: 300.00,
    preparationInstructions: 'Collect a clean mid-stream morning urine sample in a sterile container.',
    matchTerms: ['urine'],
    modality: null,
  },
  {
    name: 'Kidney Function Test (KFT)',
    category: 'KIDNEY',
    department: 'LAB',
    price: 850.00,
    preparationInstructions: 'No strict fasting required. Inform staff of ongoing blood pressure or diuretic medicines.',
    matchTerms: ['kidney', 'kft', 'creatinine', 'renal'],
    modality: null,
  },
  {
    name: 'Liver Function Test (LFT)',
    category: 'BLOOD',
    department: 'LAB',
    price: 800.00,
    preparationInstructions: '8–10 hours fasting preferred; avoid alcohol for 24 hours prior to testing.',
    matchTerms: ['liver', 'lft', 'sgpt', 'alt'],
    modality: null,
  },
  {
    name: 'Thyroid Profile (T3, T4, TSH)',
    category: 'BLOOD',
    department: 'LAB',
    price: 900.00,
    preparationInstructions: 'Morning sample preferred. Take morning thyroid medication after blood draw if advised.',
    matchTerms: ['thyroid', 'tsh'],
    modality: null,
  },
  {
    name: 'Full Body Checkup Package',
    category: 'FULL_BODY_PACKAGE',
    department: 'HEALTH_CHECKUP',
    price: 2499.00,
    preparationInstructions: '10–12 hours overnight fasting required (water allowed). Covers CBC, Lipid, KFT, LFT, HbA1c, Thyroid & Urine.',
    matchTerms: [],
    modality: null,
  },
  {
    name: 'Chest X-Ray (PA View)',
    category: 'IMAGING',
    department: 'RADIOLOGY',
    price: 550.00,
    preparationInstructions: 'Remove metallic jewellery, chains, or buttons around chest/neck before imaging.',
    matchTerms: ['chest'],
    modality: 'X_RAY',
  },
];

function mapLabStatusToBookingStatus(labStatus) {
  const s = String(labStatus || '').toUpperCase();
  if (s === 'RELEASED' || s === 'APPROVED' || s === 'RESULTED') return 'COMPLETED';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'SAMPLE_COLLECTED' || s === 'IN_PROCESS') return 'IN_PROGRESS';
  return 'BOOKED';
}

function mapRadStatusToBookingStatus(radStatus) {
  const s = String(radStatus || '').toUpperCase();
  if (s === 'RELEASED' || s === 'SIGNED' || s === 'REPORTED') return 'COMPLETED';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'ACQUIRED' || s === 'SAFETY_CHECKED') return 'IN_PROGRESS';
  return 'BOOKED';
}

async function reconcileBackfillStatus(conn, tenantId, row, desiredStatus) {
  if (!row || row.token_number != null) return 0;
  // Never overwrite a row staff explicitly altered (non-seed notes or staff cancellation)
  const isUntouchedSeedRow =
    row.notes === 'SEED_BACKFILL' ||
    (row.notes == null && (row.status !== 'CANCELLED' || desiredStatus === 'CANCELLED'));
  if (!isUntouchedSeedRow) return 0;
  if (row.status === desiredStatus) {
    if (row.notes !== 'SEED_BACKFILL') {
      await conn.query(
        `UPDATE ${DB}.test_bookings SET notes = 'SEED_BACKFILL' WHERE id = ? AND tenant_id = ?`,
        [row.id, tenantId],
      );
    }
    return 0;
  }
  await conn.query(
    `UPDATE ${DB}.test_bookings SET status = ?, notes = 'SEED_BACKFILL' WHERE id = ? AND tenant_id = ?`,
    [desiredStatus, row.id, tenantId],
  );
  return 1;
}

async function seedTenantCatalogAndBackfill(conn, tenantId) {
  const [tenantRows] = await conn.query(
    `SELECT id, slug FROM ${DB}.tenants WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [tenantId],
  );
  if (tenantRows.length === 0) {
    console.log(`Skipping tenantId=${tenantId}: tenant row does not exist.`);
    return;
  }

  // Ensure default daily capacity is set
  await conn.query(
    `UPDATE ${DB}.tenants SET test_booking_daily_capacity = 50
     WHERE id = ? AND (test_booking_daily_capacity IS NULL OR test_booking_daily_capacity <= 0)`,
    [tenantId],
  );

  const [labMasters] = await conn.query(
    `SELECT id, name, code FROM ${DB}.lab_tests_master WHERE tenant_id = ? AND is_active = 1`,
    [tenantId],
  );

  for (const tpl of CATALOG_TEMPLATES) {
    let matchedLabId = null;
    if (tpl.matchTerms.length > 0 && tpl.department === 'LAB') {
      const hit = labMasters.find((m) => {
        const hay = `${m.name || ''} ${m.code || ''}`.toLowerCase();
        return tpl.matchTerms.some((term) => hay.includes(term));
      });
      if (hit) matchedLabId = Number(hit.id);
    }

    await conn.query(
      `INSERT INTO ${DB}.test_catalog
        (tenant_id, name, category, department, price, preparation_instructions, lab_test_id, modality, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         category = VALUES(category),
         department = VALUES(department),
         price = VALUES(price),
         preparation_instructions = VALUES(preparation_instructions),
         lab_test_id = COALESCE(VALUES(lab_test_id), lab_test_id),
         modality = VALUES(modality),
         active = 1`,
      [
        tenantId,
        tpl.name,
        tpl.category,
        tpl.department,
        tpl.price,
        tpl.preparationInstructions,
        matchedLabId,
        tpl.modality,
      ],
    );
  }

  const [catRows] = await conn.query(
    `SELECT id, name, department, lab_test_id, modality FROM ${DB}.test_catalog WHERE tenant_id = ? AND active = 1`,
    [tenantId],
  );

  // Build numeric patientId -> UUID map for this demo tenant
  const [patients] = await conn.query(
    `SELECT id, uhid FROM ${DB}.patients WHERE tenant_id = ? AND status <> 'MERGED'`,
    [String(tenantId)],
  );
  const patientByNum = new Map(patients.map((p) => [toNumericId(p.id, p.uhid), p.id]));

  // Backfill existing seeded lab orders into DOCTOR_REFERRAL bookings (idempotent)
  const [labOrders] = await conn.query(
    `SELECT o.id, o.patient_id, o.encounter_id, o.ordered_by, o.ordered_at, o.status,
            m.id AS test_master_id, m.name AS test_name
     FROM ${DB}.lab_orders o
     LEFT JOIN ${DB}.lab_tests_master m ON m.id = o.test_id
     WHERE o.tenant_id = ?`,
    [tenantId],
  );

  let labBackfilled = 0;
  let labUpdated = 0;
  for (const lo of labOrders) {
    const desiredStatus = mapLabStatusToBookingStatus(lo.status);
    const [exists] = await conn.query(
      `SELECT id, status, token_number, notes
       FROM ${DB}.test_bookings
       WHERE tenant_id = ? AND lab_order_id = ? AND source = 'DOCTOR_REFERRAL'
       LIMIT 1`,
      [tenantId, lo.id],
    );
    if (exists.length > 0) {
      labUpdated += await reconcileBackfillStatus(conn, tenantId, exists[0], desiredStatus);
      continue;
    }

    const ptUuid = patientByNum.get(Number(lo.patient_id));
    if (!ptUuid) continue;

    const matchedCat =
      catRows.find((c) => c.lab_test_id && Number(c.lab_test_id) === Number(lo.test_master_id)) ||
      catRows.find((c) => c.name && lo.test_name && c.name.toLowerCase() === lo.test_name.toLowerCase());

    await conn.query(
      `INSERT INTO ${DB}.test_bookings
        (tenant_id, patient_id, catalog_id, test_name, department, booking_date, source,
         referred_by_doctor_id, encounter_id, lab_order_id, token_number, status, notes)
       VALUES (?, ?, ?, ?, 'LAB', ?, 'DOCTOR_REFERRAL', ?, ?, ?, NULL, ?, 'SEED_BACKFILL')`,
      [
        tenantId,
        ptUuid,
        matchedCat ? matchedCat.id : null,
        lo.test_name || 'Lab Test',
        toDateIso(lo.ordered_at),
        lo.ordered_by,
        lo.encounter_id != null ? String(lo.encounter_id) : null,
        lo.id,
        desiredStatus,
      ],
    );
    labBackfilled += 1;
  }

  // Backfill existing seeded radiology orders into DOCTOR_REFERRAL bookings (idempotent)
  const [radOrders] = await conn.query(
    `SELECT id, patient_id, encounter_id, ordered_by, ordered_at, status, modality, study_description
     FROM ${DB}.radiology_orders
     WHERE tenant_id = ?`,
    [tenantId],
  );

  let radBackfilled = 0;
  let radUpdated = 0;
  for (const ro of radOrders) {
    const desiredStatus = mapRadStatusToBookingStatus(ro.status);
    const [exists] = await conn.query(
      `SELECT id, status, token_number, notes
       FROM ${DB}.test_bookings
       WHERE tenant_id = ? AND radiology_order_id = ? AND source = 'DOCTOR_REFERRAL'
       LIMIT 1`,
      [tenantId, ro.id],
    );
    if (exists.length > 0) {
      radUpdated += await reconcileBackfillStatus(conn, tenantId, exists[0], desiredStatus);
      continue;
    }

    const ptUuid = patientByNum.get(Number(ro.patient_id));
    if (!ptUuid) continue;

    const matchedCat =
      catRows.find((c) => c.name && ro.study_description && c.name.toLowerCase() === ro.study_description.toLowerCase()) ||
      catRows.find((c) => c.modality && ro.modality && c.modality.toUpperCase() === String(ro.modality).toUpperCase());

    await conn.query(
      `INSERT INTO ${DB}.test_bookings
        (tenant_id, patient_id, catalog_id, test_name, department, booking_date, source,
         referred_by_doctor_id, encounter_id, radiology_order_id, token_number, status, notes)
       VALUES (?, ?, ?, ?, 'RADIOLOGY', ?, 'DOCTOR_REFERRAL', ?, ?, ?, NULL, ?, 'SEED_BACKFILL')`,
      [
        tenantId,
        ptUuid,
        matchedCat ? matchedCat.id : null,
        ro.study_description || `${ro.modality || 'Imaging'} Scan`,
        toDateIso(ro.ordered_at),
        ro.ordered_by,
        ro.encounter_id != null ? String(ro.encounter_id) : null,
        ro.id,
        desiredStatus,
      ],
    );
    radBackfilled += 1;
  }

  const [[counts]] = await conn.query(
    `SELECT
       (SELECT COUNT(*) FROM ${DB}.test_catalog WHERE tenant_id = ? AND active = 1) AS catalogCount,
       (SELECT COUNT(*) FROM ${DB}.test_bookings WHERE tenant_id = ? AND source = 'DOCTOR_REFERRAL') AS referralCount`,
    [tenantId, tenantId],
  );
  const [statusRows] = await conn.query(
    `SELECT status, COUNT(*) AS cnt
     FROM ${DB}.test_bookings
     WHERE tenant_id = ? AND source = 'DOCTOR_REFERRAL'
     GROUP BY status
     ORDER BY status`,
    [tenantId],
  );
  const breakdown = statusRows.map((r) => `${r.status}=${r.cnt}`).join(', ') || 'none';

  console.log(
    `Tenant ${tenantId} (${tenantRows[0].slug}): catalog=${counts.catalogCount}, ` +
    `referrals=${counts.referralCount} (added: lab=+${labBackfilled}, rad=+${radBackfilled}; ` +
    `updated: lab=${labUpdated}, rad=${radUpdated}) | referral statuses: ${breakdown}`,
  );
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing demo seed/backfill when NODE_ENV=production.');
  }

  loadDotEnv();
  const mysqlPassword = process.env.MYSQL_PASSWORD;
  if (!mysqlPassword) {
    throw new Error('MYSQL_PASSWORD is required (set in environment).');
  }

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
    for (const tid of DEMO_TENANT_IDS) {
      await seedTenantCatalogAndBackfill(conn, tid);
    }
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Test booking seed/backfill failed:', err.message);
  process.exit(1);
});
