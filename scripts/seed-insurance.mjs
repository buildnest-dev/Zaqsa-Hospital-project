#!/usr/bin/env node
/**
 * Idempotent seed script for Insurance & Ayushman Card Module (MVP).
 *
 * Seeds for BOTH demo hospitals (30002 Aarogya Demo & 30003 CityCare Demo):
 *   1. Enables INSURANCE feature in tenant_features.
 *   2. Adds obviously demo patient_coverages (Ayushman Bharat, Private Insurance,
 *      Expired policy, and Patient-submitted Unverified Govt Scheme).
 *   3. Adds 4 sample insurance_claims (PREAUTH_SUBMITTED, PREAUTH_APPROVED,
 *      SETTLED, REJECTED).
 *
 * Safe to run multiple times (zero duplicates). Takes MYSQL_PASSWORD from env.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';

const DEMO_SLUGS = ['aarogya-demo', 'citycare-demo'];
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

function longToUuidBytes(num) {
  const buf = Buffer.alloc(16, 0);
  buf.writeBigUInt64BE(BigInt(num), 8);
  return buf;
}

function uuidStrToBytes(uuidStr) {
  return Buffer.from(String(uuidStr).replace(/-/g, ''), 'hex');
}

function maskNum(raw) {
  const s = String(raw || '').trim();
  return s.length <= 4 ? '****' : `****${s.slice(-4)}`;
}

async function seedTenant(conn, slug) {
  const [tRows] = await conn.query(
    `SELECT id, slug, name FROM ${DB}.tenants WHERE slug = ? AND deleted_at IS NULL LIMIT 1`,
    [slug],
  );
  if (!tRows.length) {
    console.log(`Skipping tenant '${slug}': not found.`);
    return;
  }
  const tenant = tRows[0];
  const tenantId = Number(tenant.id);

  // Enable INSURANCE feature idempotently
  await conn.query(
    `INSERT INTO ${DB}.tenant_features (tenant_id, feature_key, enabled, updated_at)
     VALUES (?, 'INSURANCE', 1, NOW(6))
     ON DUPLICATE KEY UPDATE enabled = 1, updated_at = NOW(6)`,
    [tenantId],
  );

  // Pick up to 4 active patients in this tenant
  const [patients] = await conn.query(
    `SELECT id, uhid, first_name, last_name
     FROM ${DB}.patients
     WHERE tenant_id = ? AND status <> 'MERGED'
     ORDER BY created_at ASC, uhid ASC
     LIMIT 4`,
    [String(tenantId)],
  );
  if (!patients.length) {
    console.log(`Skipping coverages/claims for tenant ${tenantId}: no patients.`);
    return;
  }

  const p0 = patients[0];
  const p1 = patients[1] || patients[0];
  const p2 = patients[2] || patients[0];
  const p3 = patients[3] || patients[0];

  const today = new Date();
  const futureYear = `${today.getUTCFullYear() + 1}-12-31`;
  const pastDate = '2025-06-30';

  const coverageTemplates = [
    {
      patient: p0,
      coverageType: 'AYUSHMAN_BHARAT',
      providerName: 'Ayushman Bharat PM-JAY (Demo)',
      cardOrPolicyNumber: `PMJAY-DEMO-${tenantId}-1001`,
      relationshipToPatient: 'SELF',
      validFrom: '2026-01-01',
      validTo: futureYear,
      sumInsured: 500000.00,
      verificationStatus: 'VERIFIED_MANUALLY',
      verificationNote: 'Checked on PM-JAY demo beneficiary register',
      submittedBy: 'STAFF',
    },
    {
      patient: p1,
      coverageType: 'PRIVATE_INSURANCE',
      providerName: 'StarCare Health Demo TPA',
      cardOrPolicyNumber: `STAR-DEMO-${tenantId}-1002`,
      relationshipToPatient: 'SELF',
      validFrom: '2026-01-01',
      validTo: futureYear,
      sumInsured: 300000.00,
      verificationStatus: 'VERIFIED_MANUALLY',
      verificationNote: 'Confirmed by phone with StarCare demo desk',
      submittedBy: 'STAFF',
    },
    {
      patient: p2,
      coverageType: 'PRIVATE_INSURANCE',
      providerName: 'MedShield Expired Demo',
      cardOrPolicyNumber: `MED-EXP-${tenantId}-1003`,
      relationshipToPatient: 'SPOUSE',
      validFrom: '2024-07-01',
      validTo: pastDate,
      sumInsured: 200000.00,
      verificationStatus: 'EXPIRED',
      verificationNote: 'Policy validTo expired in demo seed',
      submittedBy: 'STAFF',
    },
    {
      patient: p3,
      coverageType: 'OTHER_GOVT_SCHEME',
      providerName: 'CGHS Demo Wellness Scheme',
      cardOrPolicyNumber: `CGHS-DEMO-${tenantId}-1004`,
      relationshipToPatient: 'SELF',
      validFrom: '2026-01-01',
      validTo: futureYear,
      sumInsured: 250000.00,
      verificationStatus: 'UNVERIFIED',
      verificationNote: null,
      submittedBy: 'PATIENT',
    },
  ];

  const coverageIds = [];
  let covAdded = 0;

  for (const tmpl of coverageTemplates) {
    const patName = `${tmpl.patient.first_name || ''} ${tmpl.patient.last_name || ''}`.trim() || tmpl.patient.uhid;
    const [existing] = await conn.query(
      `SELECT id FROM ${DB}.patient_coverages
       WHERE tenant_id = ? AND card_or_policy_number = ? LIMIT 1`,
      [tenantId, tmpl.cardOrPolicyNumber],
    );
    if (existing.length) {
      coverageIds.push({ id: existing[0].id, tmpl });
    } else {
      const [res] = await conn.query(
        `INSERT INTO ${DB}.patient_coverages
         (tenant_id, patient_id, coverage_type, provider_name, card_or_policy_number,
          policy_holder_name, relationship_to_patient, valid_from, valid_to, sum_insured,
          verification_status, verified_by, verified_at, verification_note, submitted_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(6), NOW(6))`,
        [
          tenantId,
          tmpl.patient.id,
          tmpl.coverageType,
          tmpl.providerName,
          tmpl.cardOrPolicyNumber,
          patName,
          tmpl.relationshipToPatient,
          tmpl.validFrom,
          tmpl.validTo,
          tmpl.sumInsured,
          tmpl.verificationStatus,
          tmpl.verificationStatus === 'VERIFIED_MANUALLY' ? 'seed' : null,
          tmpl.verificationStatus === 'VERIFIED_MANUALLY' ? new Date() : null,
          tmpl.verificationNote,
          tmpl.submittedBy,
        ],
      );
      coverageIds.push({ id: res.insertId, tmpl });
      covAdded++;
    }
  }

  const tenantUuidBytes = longToUuidBytes(tenantId);
  const branchUuidBytes = longToUuidBytes(1);
  const actorUuidBytes = longToUuidBytes(1);

  const claimTemplates = [
    {
      claimNumber: `CLM-DEMO-${tenantId}-01`,
      covIdx: 0,
      legacyStatus: 'PRE_AUTH_REQUESTED',
      workflowStatus: 'PREAUTH_SUBMITTED',
      claimedAmount: 25000.00,
      approvedAmount: null,
      settledAmount: null,
      patientPayableAmount: 25000.00,
      rejectionReason: null,
      refNum: `PA-DEMO-${tenantId}-01`,
      notes: 'Demo pending pre-authorization request',
    },
    {
      claimNumber: `CLM-DEMO-${tenantId}-02`,
      covIdx: 1,
      legacyStatus: 'PRE_AUTH_APPROVED',
      workflowStatus: 'PREAUTH_APPROVED',
      claimedAmount: 40000.00,
      approvedAmount: 32000.00,
      settledAmount: null,
      patientPayableAmount: 8000.00,
      rejectionReason: null,
      refNum: `PA-DEMO-${tenantId}-02`,
      notes: 'Demo approved pre-authorization awaiting final claim submission',
    },
    {
      claimNumber: `CLM-DEMO-${tenantId}-03`,
      covIdx: 0,
      legacyStatus: 'SETTLED',
      workflowStatus: 'SETTLED',
      claimedAmount: 18000.00,
      approvedAmount: 15000.00,
      settledAmount: 15000.00,
      patientPayableAmount: 3000.00,
      rejectionReason: null,
      refNum: `STL-DEMO-${tenantId}-03`,
      notes: 'Demo settled Ayushman Bharat claim',
    },
    {
      claimNumber: `CLM-DEMO-${tenantId}-04`,
      covIdx: 1,
      legacyStatus: 'REJECTED',
      workflowStatus: 'REJECTED',
      claimedAmount: 12000.00,
      approvedAmount: 0.00,
      settledAmount: null,
      patientPayableAmount: 12000.00,
      rejectionReason: 'Demo exclusion: non-covered elective wellness add-on',
      refNum: `REJ-DEMO-${tenantId}-04`,
      notes: 'Demo rejected claim',
    },
  ];

  let claimsAdded = 0;
  for (const clm of claimTemplates) {
    const covRef = coverageIds[clm.covIdx] || coverageIds[0];
    const [existing] = await conn.query(
      `SELECT id FROM ${DB}.insurance_claims
       WHERE tenant_id = ? AND claim_number = ? LIMIT 1`,
      [tenantUuidBytes, clm.claimNumber],
    );
    if (existing.length) continue;

    const claimIdBytes = uuidStrToBytes(crypto.randomUUID());
    const patUuidBytes = uuidStrToBytes(covRef.tmpl.patient.id);
    await conn.query(
      `INSERT INTO ${DB}.insurance_claims
       (id, tenant_id, branch_id, claim_number, invoice_id, patient_id, payer_id,
        coverage_id, policy_number, policy_verified, status, workflow_status,
        claimed_amount, approved_amount, settled_amount, patient_payable_amount,
        rejection_reason, reference_number, notes, submitted_at, reconciled_at,
        created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(6), ?, ?, NOW(6), NOW(6))`,
      [
        claimIdBytes,
        tenantUuidBytes,
        branchUuidBytes,
        clm.claimNumber,
        patUuidBytes,
        covRef.id,
        maskNum(covRef.tmpl.cardOrPolicyNumber),
        covRef.tmpl.verificationStatus === 'VERIFIED_MANUALLY' ? 1 : 0,
        clm.legacyStatus,
        clm.workflowStatus,
        clm.claimedAmount,
        clm.approvedAmount,
        clm.settledAmount,
        clm.patientPayableAmount,
        clm.rejectionReason,
        clm.refNum,
        clm.notes,
        clm.workflowStatus === 'SETTLED' || clm.workflowStatus === 'REJECTED' ? new Date() : null,
        actorUuidBytes,
      ],
    );
    claimsAdded++;
  }

  console.log(
    `Tenant ${tenantId} (${tenant.slug}): coverages=${coverageIds.length} (+${covAdded}), sample_claims_added=+${claimsAdded}`,
  );
}

async function main() {
  loadDotEnv();
  const mysqlPassword = process.env.MYSQL_PASSWORD;
  if (!mysqlPassword) {
    throw new Error('MYSQL_PASSWORD environment variable is required.');
  }
  const useSsl = /^(1|true|yes|required)$/i.test(String(process.env.MYSQL_SSL || '').trim());
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: mysqlPassword,
    database: DB,
    ...(useSsl ? { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
  });

  try {
    for (const slug of DEMO_SLUGS) {
      await seedTenant(conn, slug);
    }
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Insurance seed failed:', err.message);
  process.exit(1);
});
