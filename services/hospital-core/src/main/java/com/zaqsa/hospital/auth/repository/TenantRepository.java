package com.zaqsa.hospital.auth.repository;

import com.zaqsa.hospital.auth.entity.Tenant;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface TenantRepository extends JpaRepository<Tenant, Long> {
    List<Tenant> findAllByDeletedAtIsNullOrderByIdAsc();
    Optional<Tenant> findByIdAndDeletedAtIsNull(Long id);
    Optional<Tenant> findBySlugIgnoreCaseAndDeletedAtIsNull(String slug);
    boolean existsBySlug(String slug);
}
