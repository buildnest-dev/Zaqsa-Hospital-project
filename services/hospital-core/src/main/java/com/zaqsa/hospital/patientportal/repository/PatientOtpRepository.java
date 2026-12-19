package com.zaqsa.hospital.patientportal.repository;

import com.zaqsa.hospital.patientportal.entity.PatientOtp;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PatientOtpRepository extends JpaRepository<PatientOtp, Long> {

    Optional<PatientOtp> findTopByTenantIdAndPatientIdOrderByCreatedAtDescIdDesc(Long tenantId, String patientId);

    List<PatientOtp> findByTenantIdAndPatientIdAndUsedFalse(Long tenantId, String patientId);
}
