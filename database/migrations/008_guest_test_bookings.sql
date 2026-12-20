-- =============================================================================
-- Migration 008: Public Guest Test Bookings & Booking Reference
-- Plain DDL compatible with MySQL 8.0+ and TiDB Cloud (run via scripts/run_migration.py).
-- Existing rows are unaffected.
-- =============================================================================

ALTER TABLE test_bookings MODIFY COLUMN patient_id VARCHAR(36) NULL;

ALTER TABLE test_bookings ADD COLUMN guest_name VARCHAR(150) NULL;

ALTER TABLE test_bookings ADD COLUMN guest_phone VARCHAR(30) NULL;

ALTER TABLE test_bookings ADD COLUMN booking_reference VARCHAR(24) NULL;

ALTER TABLE test_bookings ADD UNIQUE KEY uq_test_booking_ref (tenant_id, booking_reference);
