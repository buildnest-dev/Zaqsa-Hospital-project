package com.zaqsa.hospital.ambulance.entity;

import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Entity
@Table(name = "ambulance_trips")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class AmbulanceTrip {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "tenant_id")
    private Long tenantId;

    @Column(name = "branch_id")
    private Long branchId;

    @Column(name = "booking_reference", length = 24)
    private String bookingReference;

    @Column(name = "ambulance_id")
    private Long ambulanceId;

    @Column(name = "requested_category", length = 30)
    @Builder.Default
    private String requestedCategory = "ICU";

    @Column(name = "caller_name", length = 150)
    private String callerName;

    @Column(name = "caller_phone", length = 30)
    private String callerPhone;

    @Column(name = "patient_uhid", length = 40)
    private String patientUhid;

    @Column(name = "patient_id")
    private Long patientId;

    @Column(name = "pickup_address", nullable = false, columnDefinition = "TEXT")
    private String pickupAddress;

    @Column(name = "destination", nullable = false, columnDefinition = "TEXT")
    private String destination;

    @Column(name = "emergency_notes", length = 500)
    private String emergencyNotes;

    @Column(name = "pickup_lat", precision = 10, scale = 7)
    private BigDecimal pickupLat;

    @Column(name = "pickup_lng", precision = 10, scale = 7)
    private BigDecimal pickupLng;

    @Column(name = "destination_lat", precision = 10, scale = 7)
    private BigDecimal destinationLat;

    @Column(name = "destination_lng", precision = 10, scale = 7)
    private BigDecimal destinationLng;

    @Column(name = "current_lat", precision = 10, scale = 7)
    private BigDecimal currentLat;

    @Column(name = "current_lng", precision = 10, scale = 7)
    private BigDecimal currentLng;

    @Column(name = "location_updated_at")
    private LocalDateTime locationUpdatedAt;

    @Column(name = "trip_type", nullable = false, columnDefinition = "ENUM('EMERGENCY_PICKUP','INTER_HOSPITAL','DISCHARGE_DROP','MORTUARY')")
    @Builder.Default
    private String tripType = "EMERGENCY_PICKUP";

    @Column(name = "status", nullable = false, columnDefinition = "ENUM('REQUESTED','DISPATCHED','AT_PICKUP','EN_ROUTE','COMPLETED','CANCELLED')")
    @Builder.Default
    private String status = "REQUESTED";

    @Column(name = "driver_id")
    private Long driverId;

    @Column(name = "driver_name", length = 150)
    private String driverName;

    @Column(name = "driver_phone", length = 30)
    private String driverPhone;

    @Column(name = "paramedic_id")
    private Long paramedicId;

    @Column(name = "requested_at", nullable = false)
    @Builder.Default
    private LocalDateTime requestedAt = LocalDateTime.now();

    @Column(name = "dispatched_at")
    private LocalDateTime dispatchedAt;

    @Column(name = "accepted_at")
    private LocalDateTime acceptedAt;

    @Column(name = "completed_at")
    private LocalDateTime completedAt;
}
