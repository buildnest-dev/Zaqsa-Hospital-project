package com.zaqsa.hospital.insurance.repository;

import com.zaqsa.hospital.insurance.entity.CoverageAccessLog;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CoverageAccessLogRepository extends JpaRepository<CoverageAccessLog, Long> {

    List<CoverageAccessLog> findByTenantIdAndCoverageIdOrderByCreatedAtDesc(Long tenantId, Long coverageId);
}
