package com.zaqsa.hospital.billing.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.UUID;

@Entity
@Table(
    name = "insurance_claims",
    uniqueConstraints = {
        @UniqueConstraint(name = "uk_claim_tenant_number", columnNames = {"tenant_id", "claim_number"})
    },
    indexes = {
        @Index(name = "idx_claim_tenant_invoice", columnList = "tenant_id, invoice_id"),
        @Index(name = "idx_claim_tenant_status", columnList = "tenant_id, status")
    }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class InsuranceClaim {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;

    @Column(name = "branch_id", nullable = false)
    private UUID branchId;

    @Column(name = "claim_number", nullable = false, length = 64)
    private String claimNumber;

    @Column(name = "invoice_id")
    private UUID invoiceId;

    @Column(name = "patient_id", nullable = false)
    private UUID patientId;

    @Column(name = "payer_id")
    private UUID payerId;

    @Column(name = "coverage_id")
    private Long coverageId;

    @Column(name = "admission_id", length = 36)
    private String admissionId;

    @Column(name = "encounter_id", length = 36)
    private String encounterId;

    @Column(name = "policy_number", nullable = false, length = 128)
    private String policyNumber;

    @Column(name = "policy_verified", nullable = false)
    @Builder.Default
    private boolean policyVerified = false;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 32)
    @Builder.Default
    private ClaimStatus status = ClaimStatus.DRAFT;

    @Column(name = "workflow_status", length = 32)
    private String workflowStatus;

    @Column(name = "claimed_amount", nullable = false, precision = 12, scale = 2)
    private BigDecimal claimedAmount;

    @Column(name = "approved_amount", precision = 12, scale = 2)
    private BigDecimal approvedAmount;

    @Column(name = "settled_amount", precision = 12, scale = 2)
    private BigDecimal settledAmount;

    @Column(name = "patient_payable_amount", precision = 12, scale = 2)
    private BigDecimal patientPayableAmount;

    @Column(name = "rejection_reason", length = 500)
    private String rejectionReason;

    @Column(name = "reference_number", length = 128)
    private String referenceNumber;

    @Column(name = "notes", length = 1000)
    private String notes;

    @Column(name = "settled_payment_id", length = 36)
    private String settledPaymentId;

    @Column(name = "settlement_idempotency_key", length = 128)
    private String settlementIdempotencyKey;

    @Column(name = "submitted_at")
    private LocalDateTime submittedAt;

    @Column(name = "reconciled_at")
    private LocalDateTime reconciledAt;

    @Column(name = "created_by", nullable = false)
    private UUID createdBy;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;
}
