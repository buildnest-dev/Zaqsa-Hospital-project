-- =============================================================================
-- Migration 007: Test Appointments / Diagnostic Bookings (MVP)
-- Safe & idempotent on MySQL 8.0+ and TiDB Cloud (when run via
-- scripts/run_migration.py or mysql CLI). Targets active DATABASE().
-- =============================================================================

-- 1. Daily test booking capacity per department on tenants (default 50).
--    Uses plain ALTER TABLE (no PREPARE/EXECUTE DDL and no TiDB-only ADD COLUMN
--    IF NOT EXISTS) so both MySQL 8.0 and TiDB Cloud behave identically;
--    scripts/run_migration.py treats duplicate column (1060) as SKIPPED.
ALTER TABLE tenants ADD COLUMN test_booking_daily_capacity INT NOT NULL DEFAULT 50;

-- 2. Unified hospital test & health-checkup package catalog
--    Reuses lab_tests_master via optional lab_test_id while adding department,
--    category (BLOOD/URINE/KIDNEY/FULL_BODY_PACKAGE/IMAGING/OTHER), and
--    preparation instructions.
CREATE TABLE IF NOT EXISTS test_catalog (
    id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id                BIGINT UNSIGNED NOT NULL,
    name                     VARCHAR(200)    NOT NULL,
    category                 VARCHAR(40)     NOT NULL,
    department               VARCHAR(64)     NOT NULL,
    price                    DECIMAL(10,2)   NOT NULL DEFAULT 0.00,
    preparation_instructions TEXT            NULL,
    lab_test_id              BIGINT UNSIGNED NULL,
    modality                 VARCHAR(32)     NULL,
    active                   TINYINT(1)      NOT NULL DEFAULT 1,
    created_at               DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_test_catalog_tenant_name (tenant_id, name),
    INDEX idx_test_catalog_tenant_active (tenant_id, active, department)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Test & checkup appointments (direct bookings + doctor referrals)
--    catalog_id is nullable and test_name/department are snapshotted so
--    ad-hoc doctor lab/radiology orders always succeed.
CREATE TABLE IF NOT EXISTS test_bookings (
    id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id              BIGINT UNSIGNED NOT NULL,
    patient_id             VARCHAR(36)     NOT NULL,
    catalog_id             BIGINT UNSIGNED NULL,
    test_name              VARCHAR(255)    NOT NULL,
    department             VARCHAR(64)     NOT NULL,
    booking_date           DATE            NOT NULL,
    source                 VARCHAR(32)     NOT NULL,
    referred_by_doctor_id  BIGINT UNSIGNED NULL,
    encounter_id           VARCHAR(64)     NULL,
    lab_order_id           BIGINT UNSIGNED NULL,
    radiology_order_id     BIGINT UNSIGNED NULL,
    token_number           INT             NULL,
    status                 VARCHAR(32)     NOT NULL DEFAULT 'BOOKED',
    notes                  VARCHAR(500)    NULL,
    created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_test_booking_token (tenant_id, department, booking_date, token_number),
    INDEX idx_test_bookings_patient (tenant_id, patient_id, booking_date),
    INDEX idx_test_bookings_staff (tenant_id, source, booking_date, department, status),
    INDEX idx_test_bookings_lab_order (tenant_id, lab_order_id),
    INDEX idx_test_bookings_rad_order (tenant_id, radiology_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
