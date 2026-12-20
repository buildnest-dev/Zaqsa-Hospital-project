package com.zaqsa.hospital.testbooking.repository;

import com.zaqsa.hospital.testbooking.entity.TestCatalogItem;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface TestCatalogRepository extends JpaRepository<TestCatalogItem, Long> {

    List<TestCatalogItem> findByTenantIdAndActiveTrueOrderByDepartmentAscNameAsc(Long tenantId);

    Optional<TestCatalogItem> findByIdAndTenantIdAndActiveTrue(Long id, Long tenantId);

    Optional<TestCatalogItem> findFirstByTenantIdAndLabTestIdAndActiveTrue(Long tenantId, Long labTestId);

    Optional<TestCatalogItem> findFirstByTenantIdAndNameIgnoreCaseAndActiveTrue(Long tenantId, String name);

    Optional<TestCatalogItem> findFirstByTenantIdAndModalityIgnoreCaseAndActiveTrue(Long tenantId, String modality);
}
