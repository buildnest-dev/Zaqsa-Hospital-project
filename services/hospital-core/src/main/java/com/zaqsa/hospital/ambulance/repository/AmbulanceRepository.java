package com.zaqsa.hospital.ambulance.repository;

import com.zaqsa.hospital.ambulance.entity.Ambulance;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface AmbulanceRepository extends JpaRepository<Ambulance, Long> {

    List<Ambulance> findAllByTenantIdOrderByIdAsc(Long tenantId);

    List<Ambulance> findAllByTenantIdAndIsActiveTrueOrderByIdAsc(Long tenantId);

    Optional<Ambulance> findByIdAndTenantId(Long id, Long tenantId);

    boolean existsByRegistrationNumberIgnoreCase(String registrationNumber);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
        UPDATE Ambulance a
        SET a.status = 'ON_TRIP', a.assignedDriverId = :driverId
        WHERE a.id = :id AND a.tenantId = :tenantId AND a.status = 'AVAILABLE' AND a.isActive = true
        """)
    int claimAvailableVehicle(@Param("id") Long id, @Param("tenantId") Long tenantId, @Param("driverId") Long driverId);
}
