-- 010_ambulance_booking.sql
-- Adds emergency ambulance options (ICU, AC, Non-AC), live GPS tracking fields,
-- booking references, and driver contact fields on top of existing tables.
-- Plain MySQL 8.0 + TiDB compatible DDL (executed via scripts/run_migration.py).

ALTER TABLE ambulances ADD COLUMN tenant_id BIGINT UNSIGNED NULL AFTER id;
ALTER TABLE ambulances ADD COLUMN ambulance_category VARCHAR(30) NULL AFTER vehicle_type;
ALTER TABLE ambulances ADD COLUMN display_name VARCHAR(120) NULL AFTER ambulance_category;
ALTER TABLE ambulances ADD COLUMN features_summary VARCHAR(255) NULL AFTER display_name;
ALTER TABLE ambulances ADD COLUMN contact_phone VARCHAR(30) NULL AFTER features_summary;
ALTER TABLE ambulances ADD COLUMN base_fare DECIMAL(10,2) NULL AFTER contact_phone;
ALTER TABLE ambulances ADD COLUMN per_km_rate DECIMAL(10,2) NULL AFTER base_fare;
ALTER TABLE ambulances ADD COLUMN assigned_driver_id BIGINT UNSIGNED NULL AFTER per_km_rate;
ALTER TABLE ambulances ADD COLUMN current_lat DECIMAL(10,7) NULL AFTER assigned_driver_id;
ALTER TABLE ambulances ADD COLUMN current_lng DECIMAL(10,7) NULL AFTER current_lat;
ALTER TABLE ambulances ADD COLUMN location_updated_at DATETIME NULL AFTER current_lng;
ALTER TABLE ambulances ADD INDEX idx_amb_tenant_cat (tenant_id, ambulance_category, status);

ALTER TABLE ambulance_trips MODIFY COLUMN ambulance_id BIGINT UNSIGNED NULL;
ALTER TABLE ambulance_trips ADD COLUMN tenant_id BIGINT UNSIGNED NULL AFTER id;
ALTER TABLE ambulance_trips ADD COLUMN branch_id BIGINT UNSIGNED NULL AFTER tenant_id;
ALTER TABLE ambulance_trips ADD COLUMN booking_reference VARCHAR(24) NULL AFTER branch_id;
ALTER TABLE ambulance_trips ADD COLUMN requested_category VARCHAR(30) NULL AFTER ambulance_id;
ALTER TABLE ambulance_trips ADD COLUMN caller_name VARCHAR(150) NULL AFTER requested_category;
ALTER TABLE ambulance_trips ADD COLUMN caller_phone VARCHAR(30) NULL AFTER caller_name;
ALTER TABLE ambulance_trips ADD COLUMN patient_uhid VARCHAR(40) NULL AFTER caller_phone;
ALTER TABLE ambulance_trips ADD COLUMN emergency_notes VARCHAR(500) NULL AFTER destination;
ALTER TABLE ambulance_trips ADD COLUMN pickup_lat DECIMAL(10,7) NULL AFTER emergency_notes;
ALTER TABLE ambulance_trips ADD COLUMN pickup_lng DECIMAL(10,7) NULL AFTER pickup_lat;
ALTER TABLE ambulance_trips ADD COLUMN destination_lat DECIMAL(10,7) NULL AFTER pickup_lng;
ALTER TABLE ambulance_trips ADD COLUMN destination_lng DECIMAL(10,7) NULL AFTER destination_lat;
ALTER TABLE ambulance_trips ADD COLUMN current_lat DECIMAL(10,7) NULL AFTER destination_lng;
ALTER TABLE ambulance_trips ADD COLUMN current_lng DECIMAL(10,7) NULL AFTER current_lat;
ALTER TABLE ambulance_trips ADD COLUMN location_updated_at DATETIME NULL AFTER current_lng;
ALTER TABLE ambulance_trips ADD COLUMN driver_name VARCHAR(150) NULL AFTER driver_id;
ALTER TABLE ambulance_trips ADD COLUMN driver_phone VARCHAR(30) NULL AFTER driver_name;
ALTER TABLE ambulance_trips ADD COLUMN accepted_at DATETIME NULL AFTER dispatched_at;
ALTER TABLE ambulance_trips ADD UNIQUE KEY uq_amb_trip_booking_ref (tenant_id, booking_reference);
ALTER TABLE ambulance_trips ADD INDEX idx_amb_trip_tenant_status (tenant_id, status, requested_at);
