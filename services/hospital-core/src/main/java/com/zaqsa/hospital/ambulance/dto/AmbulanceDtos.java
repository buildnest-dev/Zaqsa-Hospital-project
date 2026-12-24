package com.zaqsa.hospital.ambulance.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public final class AmbulanceDtos {

    private AmbulanceDtos() {}

    public record AmbulanceOptionDto(
            String category,
            String title,
            String description,
            List<String> features,
            BigDecimal baseFare,
            BigDecimal perKmRate,
            long totalVehicles,
            long availableVehicles,
            boolean availableNow
    ) {}

    public record PublicAmbulanceOptionsResponse(
            String hospitalSlug,
            String hospitalName,
            String hospitalAddress,
            String emergencyPhone,
            boolean isDemo,
            Double hospitalLat,
            Double hospitalLng,
            List<AmbulanceOptionDto> options
    ) {}

    public record PublicAmbulanceBookRequest(
            String category,
            String callerName,
            String callerPhone,
            String patientUhid,
            String pickupAddress,
            String destination,
            String emergencyNotes,
            BigDecimal pickupLat,
            BigDecimal pickupLng,
            BigDecimal destinationLat,
            BigDecimal destinationLng
    ) {}

    public record PublicAmbulanceTrackDto(
            String bookingReference,
            String status,
            String statusLabel,
            String requestedCategory,
            String categoryTitle,
            String callerName,
            String maskedCallerPhone,
            String pickupAddress,
            String destination,
            String emergencyNotes,
            boolean driverAccepted,
            String driverName,
            String contactPhone,
            String vehicleNumber,
            String vehicleDisplayName,
            BigDecimal pickupLat,
            BigDecimal pickupLng,
            BigDecimal destinationLat,
            BigDecimal destinationLng,
            BigDecimal currentLat,
            BigDecimal currentLng,
            Double distanceKm,
            Integer etaMinutes,
            Long locationAgeSeconds,
            LocalDateTime requestedAt,
            LocalDateTime acceptedAt,
            LocalDateTime locationUpdatedAt,
            LocalDateTime completedAt,
            String hospitalName,
            String hospitalSlug,
            String hospitalEmergencyPhone,
            boolean isDemo
    ) {}

    public record AmbulanceVehicleDto(
            Long id,
            Long tenantId,
            Long branchId,
            String registrationNumber,
            String vehicleType,
            String category,
            String displayName,
            String featuresSummary,
            String contactPhone,
            BigDecimal baseFare,
            BigDecimal perKmRate,
            String status,
            Long assignedDriverId,
            BigDecimal currentLat,
            BigDecimal currentLng,
            LocalDateTime locationUpdatedAt,
            boolean active
    ) {}

    public record AmbulanceCreateRequest(
            Long branchId,
            String registrationNumber,
            String category,
            String displayName,
            String featuresSummary,
            String contactPhone,
            BigDecimal baseFare,
            BigDecimal perKmRate
    ) {}

    public record AmbulanceStatusUpdateRequest(
            String status
    ) {}

    public record StaffTripDto(
            Long id,
            Long tenantId,
            String bookingReference,
            String requestedCategory,
            String status,
            String statusLabel,
            String callerName,
            String callerPhone,
            String patientUhid,
            String pickupAddress,
            String destination,
            String emergencyNotes,
            Long ambulanceId,
            String vehicleNumber,
            String vehicleDisplayName,
            Long driverId,
            String driverName,
            String driverPhone,
            BigDecimal pickupLat,
            BigDecimal pickupLng,
            BigDecimal destinationLat,
            BigDecimal destinationLng,
            BigDecimal currentLat,
            BigDecimal currentLng,
            Double distanceKm,
            Integer etaMinutes,
            Long locationAgeSeconds,
            LocalDateTime requestedAt,
            LocalDateTime acceptedAt,
            LocalDateTime locationUpdatedAt,
            LocalDateTime completedAt
    ) {}

    public record AcceptTripRequest(
            Long ambulanceId,
            String contactPhone,
            BigDecimal currentLat,
            BigDecimal currentLng
    ) {}

    public record UpdateLocationRequest(
            BigDecimal lat,
            BigDecimal lng
    ) {}

    public record UpdateTripStatusRequest(
            String status
    ) {}
}
