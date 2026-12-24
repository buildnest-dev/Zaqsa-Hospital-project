package com.zaqsa.hospital.insurance.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@Entity
@Table(
    name = "patient_coverages",
    indexes = {
        @Index(name = "idx_cov_tenant_patient", columnList = "tenant_id, patient_id, verification_status"),
        @Index(name = "idx_cov_tenant_status", columnList = "tenant_id, verification_status")
    }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PatientCoverage {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "tenant_id", nullable = false)
    private Long tenantId;

    @Column(name = "patient_id", nullable = false, length = 36)
    private String patientId;

    @Column(name = "coverage_type", nullable = false, length = 32)
    private String coverageType;

    @Column(name = "provider_name", nullable = false, length = 200)
    private String providerName;

    @Column(name = "card_or_policy_number", nullable = false, length = 64)
    private String cardOrPolicyNumber;

    @Column(name = "policy_holder_name", nullable = false, length = 150)
    private String policyHolderName;

    @Column(name = "relationship_to_patient", nullable = false, length = 40)
    @Builder.Default
    private String relationshipToPatient = "SELF";

    @Column(name = "valid_from")
    private LocalDate validFrom;

    @Column(name = "valid_to")
    private LocalDate validTo;

    @Column(name = "sum_insured", precision = 12, scale = 2)
    private BigDecimal sumInsured;

    @Column(name = "verification_status", nullable = false, length = 32)
    @Builder.Default
    private String verificationStatus = "UNVERIFIED";

    @Column(name = "verified_by", length = 64)
    private String verifiedBy;

    @Column(name = "verified_at")
    private LocalDateTime verifiedAt;

    @Column(name = "verification_note", length = 500)
    private String verificationNote;

    @Column(name = "submitted_by", nullable = false, length = 16)
    @Builder.Default
    private String submittedBy = "STAFF";

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;
}
