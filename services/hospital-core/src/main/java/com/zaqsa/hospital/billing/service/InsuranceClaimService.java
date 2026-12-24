package com.zaqsa.hospital.billing.service;

import com.zaqsa.hospital.billing.config.TenantContext;
import com.zaqsa.hospital.billing.dto.ClaimDto;
import com.zaqsa.hospital.billing.dto.SubmitClaimRequest;
import com.zaqsa.hospital.billing.entity.ClaimStatus;
import com.zaqsa.hospital.billing.entity.InsuranceClaim;
import com.zaqsa.hospital.billing.entity.Invoice;
import com.zaqsa.hospital.billing.exception.InvalidBillingStateException;
import com.zaqsa.hospital.billing.exception.ResourceNotFoundException;
import com.zaqsa.hospital.billing.repository.InsuranceClaimRepository;
import com.zaqsa.hospital.billing.repository.InsurancePayerRepository;
import com.zaqsa.hospital.billing.repository.InvoiceRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class InsuranceClaimService {

    private final InsuranceClaimRepository claimRepository;
    private final InsurancePayerRepository payerRepository;
    private final InvoiceRepository invoiceRepository;

    @Transactional
    public ClaimDto submitClaim(SubmitClaimRequest request) {
        UUID tenantId = TenantContext.getTenantId();

        payerRepository.findByIdAndTenantIdAndActiveTrue(request.getPayerId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Active insurance payer not found: " + request.getPayerId()));

        Invoice invoice = invoiceRepository.findByIdAndTenantId(request.getInvoiceId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Invoice not found: " + request.getInvoiceId()));

        if (request.getClaimedAmount().compareTo(invoice.getNetAmount()) > 0) {
            throw new InvalidBillingStateException(
                    "Claimed amount exceeds invoice net amount (" + invoice.getNetAmount() + ")");
        }

        boolean verified = verifyPolicy(request.getPayerId(), request.getPolicyNumber());

        String claimNumber = "CLM-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"))
                + "-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();

        InsuranceClaim claim = InsuranceClaim.builder()
                .tenantId(tenantId)
                .branchId(request.getBranchId())
                .claimNumber(claimNumber)
                .invoiceId(invoice.getId())
                .patientId(request.getPatientId())
                .payerId(request.getPayerId())
                .policyNumber(request.getPolicyNumber())
                .policyVerified(verified)
                .status(ClaimStatus.SUBMITTED)
                .workflowStatus("CLAIM_SUBMITTED")
                .claimedAmount(request.getClaimedAmount())
                .submittedAt(LocalDateTime.now())
                .createdBy(request.getCreatedBy())
                .build();

        return toDto(claimRepository.save(claim));
    }

    @Transactional(readOnly = true)
    public boolean verifyPolicy(UUID payerId, String policyNumber) {
        UUID tenantId = TenantContext.getTenantId();
        return payerRepository.findByIdAndTenantIdAndActiveTrue(payerId, tenantId).isPresent()
                && policyNumber != null && policyNumber.trim().length() >= 6;
    }

    @Transactional(readOnly = true)
    public ClaimDto getClaim(UUID claimId) {
        UUID tenantId = TenantContext.getTenantId();
        InsuranceClaim claim = claimRepository.findByIdAndTenantId(claimId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Claim not found: " + claimId));
        return toDto(claim);
    }

    @Transactional(readOnly = true)
    public List<ClaimDto> getClaimsByStatus(ClaimStatus status) {
        return claimRepository.findByTenantIdAndStatusOrderByCreatedAtDesc(TenantContext.getTenantId(), status)
                .stream()
                .map(this::toDto)
                .toList();
    }

    @Transactional
    public ClaimDto reconcileClaim(UUID claimId, BigDecimal approvedAmount, BigDecimal settledAmount, String rejectionReason) {
        UUID tenantId = TenantContext.getTenantId();
        InsuranceClaim claim = claimRepository.findByIdAndTenantId(claimId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Claim not found: " + claimId));

        if (claim.getCoverageId() != null) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Conflict",
                    "Claims linked to patient coverage must be managed via /insurance/claims");
        }

        if (rejectionReason != null && !rejectionReason.isBlank()) {
            claim.setStatus(ClaimStatus.REJECTED);
            claim.setWorkflowStatus("REJECTED");
            claim.setRejectionReason(rejectionReason);
        } else {
            claim.setApprovedAmount(approvedAmount);
            claim.setSettledAmount(settledAmount);
            boolean isSettled = settledAmount != null && settledAmount.compareTo(BigDecimal.ZERO) > 0;
            claim.setStatus(isSettled ? ClaimStatus.SETTLED : ClaimStatus.APPROVED);
            claim.setWorkflowStatus(isSettled ? "SETTLED" : "CLAIM_SUBMITTED");
        }
        claim.setReconciledAt(LocalDateTime.now());
        return toDto(claimRepository.save(claim));
    }

    private ClaimDto toDto(InsuranceClaim claim) {
        return ClaimDto.builder()
                .id(claim.getId())
                .tenantId(claim.getTenantId())
                .branchId(claim.getBranchId())
                .claimNumber(claim.getClaimNumber())
                .invoiceId(claim.getInvoiceId())
                .patientId(claim.getPatientId())
                .payerId(claim.getPayerId())
                .policyNumber(claim.getPolicyNumber())
                .policyVerified(claim.isPolicyVerified())
                .status(claim.getStatus())
                .claimedAmount(claim.getClaimedAmount())
                .approvedAmount(claim.getApprovedAmount())
                .settledAmount(claim.getSettledAmount())
                .rejectionReason(claim.getRejectionReason())
                .submittedAt(claim.getSubmittedAt())
                .reconciledAt(claim.getReconciledAt())
                .build();
    }
}
