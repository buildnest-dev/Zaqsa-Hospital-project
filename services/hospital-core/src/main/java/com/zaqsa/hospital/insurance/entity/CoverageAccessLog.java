package com.zaqsa.hospital.insurance.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.LocalDateTime;

@Entity
@Table(
    name = "coverage_access_log",
    indexes = {
        @Index(name = "idx_cov_log_tenant_cov", columnList = "tenant_id, coverage_id, created_at")
    }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CoverageAccessLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "tenant_id", nullable = false)
    private Long tenantId;

    @Column(name = "user_id", nullable = false, length = 64)
    private String userId;

    @Column(name = "patient_id", nullable = false, length = 36)
    private String patientId;

    @Column(name = "coverage_id", nullable = false)
    private Long coverageId;

    @Column(name = "action", nullable = false, length = 32)
    private String action;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;
}
