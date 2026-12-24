package com.zaqsa.hospital.ambulance.entity;

import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Entity
@Table(name = "ambulances")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Ambulance {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "tenant_id")
    private Long tenantId;

    @Column(name = "branch_id", nullable = false)
    private Long branchId;

    @Column(name = "registration_number", nullable = false, unique = true, length = 20)
    private String registrationNumber;

    @Column(name = "vehicle_type", nullable = false, columnDefinition = "ENUM('BLS','ALS','MORTUARY','NEONATAL')")
    @Builder.Default
    private String vehicleType = "BLS";

    @Column(name = "ambulance_category", length = 30)
    @Builder.Default
    private String ambulanceCategory = "NON_AC";

    @Column(name = "display_name", length = 120)
    private String displayName;

    @Column(name = "features_summary", length = 255)
    private String featuresSummary;

    @Column(name = "contact_phone", length = 30)
    private String contactPhone;

    @Column(name = "base_fare", precision = 10, scale = 2)
    private BigDecimal baseFare;

    @Column(name = "per_km_rate", precision = 10, scale = 2)
    private BigDecimal perKmRate;

    @Column(name = "assigned_driver_id")
    private Long assignedDriverId;

    @Column(name = "current_lat", precision = 10, scale = 7)
    private BigDecimal currentLat;

    @Column(name = "current_lng", precision = 10, scale = 7)
    private BigDecimal currentLng;

    @Column(name = "location_updated_at")
    private LocalDateTime locationUpdatedAt;

    @Column(name = "status", nullable = false, columnDefinition = "ENUM('AVAILABLE','ON_TRIP','MAINTENANCE','INACTIVE')")
    @Builder.Default
    private String status = "AVAILABLE";

    @Column(name = "gps_device_id", length = 100)
    private String gpsDeviceId;

    @Column(name = "is_active", nullable = false)
    @Builder.Default
    private Boolean isActive = true;
}
