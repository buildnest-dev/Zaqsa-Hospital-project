package com.zaqsa.hospital.ambulance.repository;

import com.zaqsa.hospital.ambulance.entity.AmbulanceTrip;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface AmbulanceTripRepository extends JpaRepository<AmbulanceTrip, Long> {

    Optional<AmbulanceTrip> findByTenantIdAndBookingReferenceIgnoreCase(Long tenantId, String bookingReference);

    Optional<AmbulanceTrip> findByIdAndTenantId(Long id, Long tenantId);

    List<AmbulanceTrip> findTop100ByTenantIdOrderByRequestedAtDesc(Long tenantId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
        UPDATE AmbulanceTrip t
        SET t.status = 'DISPATCHED',
            t.driverId = :driverId,
            t.driverName = :driverName,
            t.driverPhone = :driverPhone,
            t.ambulanceId = :ambulanceId,
            t.dispatchedAt = :now,
            t.acceptedAt = :now,
            t.currentLat = :lat,
            t.currentLng = :lng,
            t.locationUpdatedAt = :locAt
        WHERE t.id = :tripId AND t.tenantId = :tenantId AND t.status = 'REQUESTED'
        """)
    int claimRequestedTrip(
            @Param("tripId") Long tripId,
            @Param("tenantId") Long tenantId,
            @Param("driverId") Long driverId,
            @Param("driverName") String driverName,
            @Param("driverPhone") String driverPhone,
            @Param("ambulanceId") Long ambulanceId,
            @Param("now") LocalDateTime now,
            @Param("lat") BigDecimal lat,
            @Param("lng") BigDecimal lng,
            @Param("locAt") LocalDateTime locAt
    );
}
