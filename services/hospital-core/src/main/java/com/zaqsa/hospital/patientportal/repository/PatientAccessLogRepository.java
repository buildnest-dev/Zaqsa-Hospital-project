package com.zaqsa.hospital.patientportal.repository;

import com.zaqsa.hospital.patientportal.entity.PatientAccessLog;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PatientAccessLogRepository extends JpaRepository<PatientAccessLog, Long> {
}
