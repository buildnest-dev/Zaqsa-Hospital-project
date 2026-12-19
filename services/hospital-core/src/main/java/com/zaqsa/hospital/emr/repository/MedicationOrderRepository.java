package com.zaqsa.hospital.emr.repository;

import com.zaqsa.hospital.emr.entity.MedStatus;
import com.zaqsa.hospital.emr.entity.MedicationOrder;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface MedicationOrderRepository extends JpaRepository<MedicationOrder, UUID> {

    Optional<MedicationOrder> findByIdAndTenantId(UUID id, String tenantId);

    List<MedicationOrder> findByEncounterIdAndTenantIdOrderByOrderedAtDesc(UUID encounterId, String tenantId);

    List<MedicationOrder> findByEncounterIdAndTenantIdAndStatus(UUID encounterId, String tenantId, MedStatus status);

    List<MedicationOrder> findByPatientIdAndTenantIdOrderByOrderedAtDesc(UUID patientId, String tenantId);
}
