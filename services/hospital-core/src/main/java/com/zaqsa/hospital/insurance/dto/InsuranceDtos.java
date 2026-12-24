package com.zaqsa.hospital.insurance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

public final class InsuranceDtos {

    private InsuranceDtos() {}

    public record CoverageDto(
            Long id,
            Long tenantId,
            String patientId,
            String coverageType,
            String providerName,
            String maskedNumber,
            String policyHolderName,
            String relationshipToPatient,
            LocalDate validFrom,
            LocalDate validTo,
            BigDecimal sumInsured,
            String verificationStatus,
            String verifiedBy,
            LocalDateTime verifiedAt,
            String verificationNote,
            String submittedBy,
            String statusLabel,
            String manualNotice,
            LocalDateTime createdAt,
            LocalDateTime updatedAt
    ) {}

    public record CoverageRevealDto(
            Long id,
            String patientId,
            String coverageType,
            String providerName,
            String fullNumber,
            String maskedNumber,
            LocalDateTime loggedAt
    ) {}

    public record CoverageUpsertRequest(
            String coverageType,
            String providerName,
            String cardOrPolicyNumber,
            String policyHolderName,
            String relationshipToPatient,
            LocalDate validFrom,
            LocalDate validTo,
            BigDecimal sumInsured
    ) {}

    public record VerifyCoverageRequest(
            String status,
            String verificationNote
    ) {}

    public record InvoiceSplitDto(
            String invoiceId,
            String invoiceNumber,
            String invoiceStatus,
            BigDecimal netAmount,
            BigDecimal insurancePortion,
            BigDecimal patientPaidPortion,
            BigDecimal patientPayableAmount,
            BigDecimal balanceDue
    ) {}

    public record InsuranceClaimDto(
            String id,
            String claimNumber,
            Long coverageId,
            String coverageType,
            String providerName,
            String maskedPolicyNumber,
            String patientId,
            String patientName,
            String patientUhid,
            String admissionId,
            String encounterId,
            String invoiceId,
            String invoiceNumber,
            String status,
            String legacyStatus,
            BigDecimal requestedAmount,
            BigDecimal approvedAmount,
            BigDecimal settledAmount,
            BigDecimal patientPayableAmount,
            String rejectionReason,
            String referenceNumber,
            String notes,
            String settledPaymentId,
            LocalDateTime submittedAt,
            LocalDateTime reconciledAt,
            LocalDateTime createdAt,
            LocalDateTime updatedAt,
            InvoiceSplitDto invoiceSplit
    ) {}

    public record CreateClaimRequest(
            String patientId,
            Long coverageId,
            String admissionId,
            String encounterId,
            String invoiceId,
            BigDecimal requestedAmount,
            String referenceNumber,
            String notes,
            Boolean submitPreauth
    ) {}

    public record TransitionClaimRequest(
            String status,
            BigDecimal approvedAmount,
            BigDecimal settledAmount,
            String rejectionReason,
            String referenceNumber,
            String notes,
            String idempotencyKey
    ) {}

    public record SettleClaimRequest(
            BigDecimal settledAmount,
            String referenceNumber,
            String notes,
            String idempotencyKey
    ) {}

    public record PatientInsuranceSummaryDto(
            String disclaimer,
            List<CoverageDto> coverages,
            List<PatientAdmissionClaimDto> claims
    ) {}

    public record PatientAdmissionClaimDto(
            String id,
            String claimNumber,
            String providerName,
            String coverageType,
            String maskedPolicyNumber,
            String admissionId,
            String encounterId,
            String invoiceNumber,
            String status,
            BigDecimal requestedAmount,
            BigDecimal approvedAmount,
            BigDecimal settledAmount,
            BigDecimal patientPayableAmount,
            LocalDateTime updatedAt
    ) {}
}
