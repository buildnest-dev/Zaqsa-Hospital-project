-- =============================================================================
-- Migration 009: Insurance & Ayushman Card Coverage + Extended Claims (MVP)
-- Compatible with MySQL 8.0+ and TiDB Cloud via scripts/run_migration.py.
-- Plain statements only (no IF NOT EXISTS on ALTER TABLE, no ENUM MODIFY).
-- =============================================================================

-- 1. Patient manual health insurance / Ayushman Bharat / govt scheme coverages
CREATE TABLE IF NOT EXISTS patient_coverages (
    id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id               BIGINT UNSIGNED NOT NULL,
    patient_id              VARCHAR(36)     NOT NULL,
    coverage_type           VARCHAR(32)     NOT NULL,
    provider_name           VARCHAR(200)    NOT NULL,
    card_or_policy_number   VARCHAR(64)     NOT NULL,
    policy_holder_name      VARCHAR(150)    NOT NULL,
    relationship_to_patient VARCHAR(40)     NOT NULL DEFAULT 'SELF',
    valid_from              DATE            NULL,
    valid_to                DATE            NULL,
    sum_insured             DECIMAL(12,2)   NULL,
    verification_status     VARCHAR(32)     NOT NULL DEFAULT 'UNVERIFIED',
    verified_by             VARCHAR(64)     NULL,
    verified_at             DATETIME(6)     NULL,
    verification_note       VARCHAR(500)    NULL,
    submitted_by            VARCHAR(16)     NOT NULL DEFAULT 'STAFF',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX idx_cov_tenant_patient (tenant_id, patient_id, verification_status),
    INDEX idx_cov_tenant_status (tenant_id, verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Extend existing insurance_claims table (keeps status ENUM column untouched)
ALTER TABLE insurance_claims MODIFY COLUMN invoice_id BINARY(16) NULL;
ALTER TABLE insurance_claims MODIFY COLUMN payer_id BINARY(16) NULL;
ALTER TABLE insurance_claims ADD COLUMN coverage_id BIGINT UNSIGNED NULL;
ALTER TABLE insurance_claims ADD COLUMN admission_id VARCHAR(36) NULL;
ALTER TABLE insurance_claims ADD COLUMN encounter_id VARCHAR(36) NULL;
ALTER TABLE insurance_claims ADD COLUMN workflow_status VARCHAR(32) NULL;
ALTER TABLE insurance_claims ADD COLUMN patient_payable_amount DECIMAL(12,2) NULL;
ALTER TABLE insurance_claims ADD COLUMN reference_number VARCHAR(128) NULL;
ALTER TABLE insurance_claims ADD COLUMN notes VARCHAR(1000) NULL;
ALTER TABLE insurance_claims ADD COLUMN settled_payment_id VARCHAR(36) NULL;
ALTER TABLE insurance_claims ADD COLUMN settlement_idempotency_key VARCHAR(128) NULL;
ALTER TABLE insurance_claims ADD INDEX idx_claim_tenant_coverage (tenant_id, coverage_id);
ALTER TABLE insurance_claims ADD INDEX idx_claim_tenant_patient (tenant_id, patient_id);

-- 3. Audit trail for coverage creation, updates, verification, and number reveal
CREATE TABLE IF NOT EXISTS coverage_access_log (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id   BIGINT UNSIGNED NOT NULL,
    user_id     VARCHAR(64)     NOT NULL,
    patient_id  VARCHAR(36)     NOT NULL,
    coverage_id BIGINT UNSIGNED NOT NULL,
    action      VARCHAR(32)     NOT NULL,
    created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX idx_cov_log_tenant_cov (tenant_id, coverage_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
