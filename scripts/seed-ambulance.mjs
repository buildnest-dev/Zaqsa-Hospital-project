#!/usr/bin/env node
/**
 * Idempotent seed script for Emergency Ambulance Fleet & Driver Accounts
 * for Aarogya Demo (aarogya-demo) and CityCare Demo (citycare-demo).
 *
 * Environment variables:
 *   MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE, MYSQL_SSL
 *   SEED_DEMO_PASSWORD (or DEMO_STAFF_PASSWORD)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

const DB = process.env.MYSQL_DATABASE || 'zaqsa_hospital';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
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

const TENANT_CONFIGS = [
  {
    slug: 'aarogya-demo',
    drivers: [
      {
        username: 'driver_aarogya',
        name: 'Rajesh Mondal (Ambulance Driver)',
        phone: '+91-98300-77101',
        email: 'driver.aarogya@demo.zaqsa.health',
      },
      {
        username: 'driver2_aarogya',
        name: 'Subhash Das (Ambulance Driver 2)',
        phone: '+91-98300-77109',
        email: 'driver2.aarogya@demo.zaqsa.health',
      },
    ],
    vehicles: [
      {
        reg: 'WB-02-AMB-101',
        type: 'ALS',
        category: 'ICU',
        name: 'Aarogya Cardiac ICU Ventilator Unit',
        features: 'Transport Ventilator, Multipara ECG Monitor, Defibrillator, Oxygen + AC',
        phone: '+91-98300-77101',
        baseFare: 2500,
        perKm: 85,
      },
      {
        reg: 'WB-02-AMB-102',
        type: 'BLS',
        category: 'AC',
        name: 'Aarogya AC BLS Oxygen Ambulance',
        features: 'Air Conditioned Cabin, Medical Oxygen Supply, Hydraulic Stretcher, First Aid',
        phone: '+91-98300-77102',
        baseFare: 1200,
        perKm: 45,
      },
      {
        reg: 'WB-02-AMB-103',
        type: 'BLS',
        category: 'NON_AC',
        name: 'Aarogya Non-AC Rapid Response Unit',
        features: 'Rapid Dispatch, Collapsible Stretcher, Portable Oxygen Cylinder, Trauma Kit',
        phone: '+91-98300-77103',
        baseFare: null,
        perKm: null,
      },
    ],
  },
  {
    slug: 'citycare-demo',
    drivers: [
      {
        username: 'driver_citycare',
        name: 'Suresh Gowda (Ambulance Driver)',
        phone: '+91-98450-88101',
        email: 'driver.citycare@demo.zaqsa.health',
      },
    ],
    vehicles: [
      {
        reg: 'KA-01-AMB-201',
        type: 'ALS',
        category: 'ICU',
        name: 'CityCare Critical Care ICU Unit',
        features: 'Transport Ventilator, Defibrillator, Syringe Pumps, Multipara Monitor + AC',
        phone: '+91-98450-88101',
        baseFare: 2600,
        perKm: 90,
      },
      {
        reg: 'KA-01-AMB-202',
        type: 'BLS',
        category: 'AC',
        name: 'CityCare AC Ambulance (BLS)',
        features: 'Air Conditioned Cabin, Dual Oxygen Cylinders, Stretcher, Trauma Kit',
        phone: '+91-98450-88102',
        baseFare: 1300,
        perKm: 50,
      },
      {
        reg: 'KA-01-AMB-203',
        type: 'BLS',
        category: 'NON_AC',
        name: 'CityCare Standard Non-AC Ambulance',
        features: 'Fast Dispatch, Stretcher, Portable Oxygen, First-Aid Kit',
        phone: '+91-98450-88103',
        baseFare: null,
        perKm: null,
      },
    ],
  },
];

async function upsertDriver(conn, tenantId, branchId, roleId, drv, passwordHash) {
  const [uRows] = await conn.query(
    `SELECT id FROM users WHERE tenant_id = ? AND username = ? AND deleted_at IS NULL LIMIT 1`,
    [tenantId, drv.username],
  );
  let driverUserId;
  let created = false;
  if (uRows.length) {
    driverUserId = uRows[0].id;
    await conn.query(
      `UPDATE users SET full_name = ?, phone = ?, branch_id = ?, status = 'ACTIVE' WHERE id = ?`,
      [drv.name, drv.phone, branchId, driverUserId],
    );
  } else {
    const [ins] = await conn.query(
      `INSERT INTO users (uuid, tenant_id, branch_id, full_name, email, phone, username, password_hash, mfa_enabled, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', NOW(), NOW())`,
      [
        uuidFromTag(`user:${tenantId}:${drv.username}`),
        tenantId,
        branchId,
        drv.name,
        drv.email,
        drv.phone,
        drv.username,
        passwordHash,
      ],
    );
    driverUserId = ins.insertId;
    created = true;
  }
  await conn.query(
    `INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)`,
    [driverUserId, roleId],
  );
  return { created, username: drv.username };
}

async function seedTenant(conn, cfg, passwordHash) {
  const [tRows] = await conn.query(
    `SELECT id, slug FROM tenants WHERE slug = ? AND deleted_at IS NULL LIMIT 1`,
    [cfg.slug],
  );
  if (!tRows.length) {
    console.log(`Skipping ${cfg.slug}: tenant not found.`);
    return;
  }
  const tenantId = tRows[0].id;

  const [bRows] = await conn.query(
    `SELECT id FROM branches WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1`,
    [tenantId],
  );
  if (!bRows.length) {
    console.log(`Skipping ${cfg.slug}: no active branch.`);
    return;
  }
  const branchId = bRows[0].id;

  await conn.query(
    `INSERT INTO roles (tenant_id, name, slug, description, is_system, created_at)
     VALUES (?, 'Ambulance Driver', 'AMBULANCE_DRIVER', 'Ambulance fleet drivers — accept emergency requests and share live GPS', 1, NOW())
     ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
    [tenantId],
  );
  const [[roleRow]] = await conn.query(
    `SELECT id FROM roles WHERE tenant_id = ? AND slug = 'AMBULANCE_DRIVER' LIMIT 1`,
    [tenantId],
  );

  let driversCreated = 0;
  let driversExisting = 0;
  const existingUsernames = [];
  for (const drv of cfg.drivers) {
    const res = await upsertDriver(conn, tenantId, branchId, roleRow.id, drv, passwordHash);
    if (res.created) {
      driversCreated++;
    } else {
      driversExisting++;
      existingUsernames.push(res.username);
    }
  }

  let addedVehicles = 0;
  for (const v of cfg.vehicles) {
    const [existing] = await conn.query(
      `SELECT id FROM ambulances WHERE registration_number = ? LIMIT 1`,
      [v.reg],
    );
    if (existing.length) {
      await conn.query(
        `UPDATE ambulances
         SET tenant_id = ?, branch_id = ?, vehicle_type = ?, ambulance_category = ?, display_name = ?,
             features_summary = ?, contact_phone = ?, base_fare = ?, per_km_rate = ?, is_active = 1
         WHERE id = ?`,
        [tenantId, branchId, v.type, v.category, v.name, v.features, v.phone, v.baseFare, v.perKm, existing[0].id],
      );
    } else {
      await conn.query(
        `INSERT INTO ambulances
         (tenant_id, branch_id, registration_number, vehicle_type, ambulance_category, display_name,
          features_summary, contact_phone, base_fare, per_km_rate, status, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', 1)`,
        [tenantId, branchId, v.reg, v.type, v.category, v.name, v.features, v.phone, v.baseFare, v.perKm],
      );
      addedVehicles++;
    }
  }

  console.log(
    `Tenant ${tenantId} (${cfg.slug}): driversCreated=${driversCreated}, driversExisting=${driversExisting}` +
    (driversExisting > 0 ? ` [${existingUsernames.join(',')} password NOT changed]` : '') +
    `, ambulancesCreated=${addedVehicles}, ambulancesTotal=${cfg.vehicles.length}`,
  );
}

async function main() {
  if (!process.env.MYSQL_HOST) {
    loadDotEnv();
  }
  const password = process.env.SEED_DEMO_PASSWORD || process.env.DEMO_STAFF_PASSWORD;
  if (!password) {
    console.error('ERROR: Set SEED_DEMO_PASSWORD (or DEMO_STAFF_PASSWORD) in environment.');
    process.exit(1);
  }
  const passwordHash = await bcrypt.hash(password, 10);

  const ssl = String(process.env.MYSQL_SSL || '').toLowerCase() === 'true'
    ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
    : undefined;

  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || '3306'),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: DB,
    ssl,
  });

  try {
    for (const cfg of TENANT_CONFIGS) {
      await seedTenant(conn, cfg, passwordHash);
    }
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Seed ambulance failed:', err.message);
  process.exit(1);
});
