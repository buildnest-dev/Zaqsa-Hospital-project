package com.zaqsa.hospital.insurance.repository;

import com.zaqsa.hospital.insurance.entity.PatientCoverage;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PatientCoverageRepository extends JpaRepository<PatientCoverage, Long> {

    List<PatientCoverage> findByTenantIdAndPatientIdOrderByCreatedAtDesc(Long tenantId, String patientId);

    Optional<PatientCoverage> findByIdAndTenantId(Long id, Long tenantId);

    Optional<PatientCoverage> findByIdAndTenantIdAndPatientId(Long id, Long tenantId, String patientId);

    List<PatientCoverage> findByTenantIdOrderByCreatedAtDesc(Long tenantId);
}
