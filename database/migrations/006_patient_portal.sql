-- =============================================================================
-- Migration 006: Read-Only Patient Portal (OTP authentication & audit logging)
-- Safe & idempotent on MySQL 8.3+ / TiDB Cloud.
-- Targets active DATABASE() (zaqsa_hospital).
-- =============================================================================

CREATE TABLE IF NOT EXISTS patient_otp (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id  BIGINT UNSIGNED NOT NULL,
    patient_id VARCHAR(36)     NOT NULL,
    otp_hash   VARCHAR(255)    NOT NULL,
    expires_at DATETIME(6)     NOT NULL,
    attempts   INT             NOT NULL DEFAULT 0,
    used       TINYINT(1)      NOT NULL DEFAULT 0,
    created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX idx_patient_otp_lookup (tenant_id, patient_id, used, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_access_log (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id  BIGINT UNSIGNED NOT NULL,
    patient_id VARCHAR(36)     NOT NULL,
    action     VARCHAR(80)     NOT NULL,
    ip         VARCHAR(64)     NULL,
    created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX idx_patient_access_log_lookup (tenant_id, patient_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
