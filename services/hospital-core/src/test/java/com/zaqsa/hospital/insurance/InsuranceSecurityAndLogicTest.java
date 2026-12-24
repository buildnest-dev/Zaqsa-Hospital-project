package com.zaqsa.hospital.insurance;

import com.zaqsa.hospital.billing.entity.ClaimStatus;
import com.zaqsa.hospital.billing.entity.InsuranceClaim;
import com.zaqsa.hospital.billing.repository.InsuranceClaimRepository;
import com.zaqsa.hospital.billing.repository.InsurancePayerRepository;
import com.zaqsa.hospital.billing.repository.InvoiceRepository;
import com.zaqsa.hospital.billing.repository.PaymentRepository;
import com.zaqsa.hospital.billing.service.InsuranceClaimService;
import com.zaqsa.hospital.billing.service.PaymentService;
import com.zaqsa.hospital.emr.repository.EncounterRepository;
import com.zaqsa.hospital.insurance.dto.InsuranceDtos.SettleClaimRequest;
import com.zaqsa.hospital.insurance.dto.InsuranceDtos.TransitionClaimRequest;
import com.zaqsa.hospital.insurance.repository.CoverageAccessLogRepository;
import com.zaqsa.hospital.insurance.repository.PatientCoverageRepository;
import com.zaqsa.hospital.insurance.service.InsuranceService;
import com.zaqsa.hospital.ipd.repository.AdmissionRepository;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.GatewayRbacPolicy;
import com.zaqsa.hospital.shared.security.TenantContext;
import com.zaqsa.hospital.shared.security.TenantEntitlementSnapshot;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

class InsuranceSecurityAndLogicTest {

    private final GatewayRbacPolicy policy = new GatewayRbacPolicy();

    @AfterEach
    void clearCtx() {
        TenantContext.clear();
    }

    @Test
    void rbacSeparatesAdminReceptionDoctorPharmacistAndPatient() {
        // Admin can settle and reject
        assertTrue(policy.isAuthorized("/insurance/claims/abc/settle", "POST", List.of("HOSPITAL_ADMIN")));
        assertTrue(policy.isAuthorized("/insurance/claims/abc/reject", "POST", List.of("HOSPITAL_ADMIN")));
        assertTrue(policy.isAuthorized("/insurance/coverages/10/reveal", "POST", List.of("HOSPITAL_ADMIN")));

        // Reception can add/edit/verify/reveal/create/transition, but CANNOT settle or reject
        assertTrue(policy.isAuthorized("/insurance/patients/u1/coverages", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/insurance/coverages/10/verify", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/insurance/coverages/10/reveal", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/insurance/claims", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/insurance/claims/abc/transition", "POST", List.of("RECEPTIONIST")));
        assertFalse(policy.isAuthorized("/insurance/claims/abc/settle", "POST", List.of("RECEPTIONIST")));
        assertFalse(policy.isAuthorized("/insurance/claims/abc/reject", "POST", List.of("RECEPTIONIST")));

        // Doctor gets read-only masked status, blocked from writes & reveal
        assertTrue(policy.isAuthorized("/insurance/patients/u1/coverages", "GET", List.of("DOCTOR")));
        assertTrue(policy.isAuthorized("/insurance/patients/u1/claims", "GET", List.of("DOCTOR")));
        assertFalse(policy.isAuthorized("/insurance/patients/u1/coverages", "POST", List.of("DOCTOR")));
        assertFalse(policy.isAuthorized("/insurance/coverages/10/reveal", "POST", List.of("DOCTOR")));

        // Non-clinical ancillary roles & Owner get nothing on /insurance/**
        assertFalse(policy.isAuthorized("/insurance/patients/u1/coverages", "GET", List.of("PHARMACIST")));
        assertFalse(policy.isAuthorized("/insurance/patients/u1/coverages", "GET", List.of("LAB_TECH")));
        assertFalse(policy.isAuthorized("/insurance/patients/u1/coverages", "GET", List.of("OWNER")));

        // Patient & Staff strict separation
        assertTrue(policy.isAuthorized("/patient/insurance", "GET", List.of("PATIENT")));
        assertTrue(policy.isAuthorized("/patient/h/aarogya-demo/insurance", "POST", List.of("PATIENT")));
        assertFalse(policy.isAuthorized("/patient/insurance", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(policy.isAuthorized("/insurance/patients/u1/coverages", "GET", List.of("PATIENT")));

        // Legacy reconcile restricted strictly to HOSPITAL_ADMIN; other /billing rules unchanged
        assertTrue(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("HOSPITAL_ADMIN")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("OWNER")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("PHARMACIST")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("BILLING")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("CLAIMS")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("RECEPTIONIST")));
        assertFalse(policy.isAuthorized("/billing/claims/c1/reconcile", "PUT", List.of("SUPER_ADMIN")));
        assertTrue(policy.isAuthorized("/billing/claims", "GET", List.of("OWNER")));
        assertTrue(policy.isAuthorized("/billing/claims", "POST", List.of("CLAIMS")));
        assertTrue(policy.isAuthorized("/billing/ledger", "GET", List.of("PHARMACIST")));
    }

    @Test
    void featureGateBlocksDisabledAndUnknownFeaturesCleanly() {
        assertEquals("INSURANCE", policy.resolveRequiredFeature("/insurance/claims").orElse(null));
        assertEquals("INSURANCE", policy.resolveRequiredFeature("/patient/insurance").orElse(null));
        assertEquals("INSURANCE", policy.resolveRequiredFeature("/patient/h/aarogya-demo/insurance").orElse(null));

        TenantEntitlementSnapshot snap = new TenantEntitlementSnapshot(
                30002L,
                "Aarogya",
                "ACTIVE",
                "ACTIVE",
                "Asia/Kolkata",
                60,
                true,
                true,
                Map.of("BILLING", true, "INSURANCE", false)
        );
        assertTrue(snap.isFeatureDisabled("INSURANCE"));
        assertTrue(snap.isFeatureDisabled("UNKNOWN_FEATURE"));
        assertFalse(snap.isFeatureDisabled("BILLING"));
    }

    @Test
    void legacyAndWorkflowStatusesStaySynchronizedAcrossBothFlows() {
        UUID tenantUuid = new UUID(0L, 30002L);
        UUID claimId = UUID.randomUUID();
        UUID patientUuid = UUID.randomUUID();

        InsuranceClaimRepository claimRepo = Mockito.mock(InsuranceClaimRepository.class);
        PatientCoverageRepository covRepo = Mockito.mock(PatientCoverageRepository.class);
        CoverageAccessLogRepository logRepo = Mockito.mock(CoverageAccessLogRepository.class);
        PatientRepository patRepo = Mockito.mock(PatientRepository.class);
        InvoiceRepository invRepo = Mockito.mock(InvoiceRepository.class);
        PaymentRepository payRepo = Mockito.mock(PaymentRepository.class);
        PaymentService paySvc = Mockito.mock(PaymentService.class);
        AdmissionRepository admRepo = Mockito.mock(AdmissionRepository.class);
        EncounterRepository encRepo = Mockito.mock(EncounterRepository.class);
        InsurancePayerRepository payerRepo = Mockito.mock(InsurancePayerRepository.class);

        InsuranceService insuranceService = new InsuranceService(
                covRepo, logRepo, claimRepo, patRepo, invRepo, payRepo, paySvc, admRepo, encRepo);
        InsuranceClaimService legacyService = new InsuranceClaimService(claimRepo, payerRepo, invRepo);

        when(claimRepo.save(any(InsuranceClaim.class))).thenAnswer(inv -> inv.getArgument(0));
        when(patRepo.findByIdAndTenantId(patientUuid, "30002")).thenReturn(Optional.empty());

        TenantContext.set(new TenantContext("1", 30002L, 1L, List.of("HOSPITAL_ADMIN"), "HOSPITAL_ADMIN", "Asia/Kolkata", 60, true, true));

        // 1. New flow settleClaim -> updates legacy status to SETTLED
        InsuranceClaim submittedForSettle = InsuranceClaim.builder()
                .id(claimId)
                .tenantId(tenantUuid)
                .branchId(new UUID(0L, 1L))
                .claimNumber("CLM-SYNC-01")
                .patientId(patientUuid)
                .policyNumber("****1111")
                .status(ClaimStatus.SUBMITTED)
                .workflowStatus("CLAIM_SUBMITTED")
                .claimedAmount(new BigDecimal("1000.00"))
                .approvedAmount(new BigDecimal("800.00"))
                .createdBy(new UUID(0L, 1L))
                .build();
        when(claimRepo.findByIdAndTenantId(claimId, tenantUuid)).thenReturn(Optional.of(submittedForSettle));

        insuranceService.settleClaim(claimId, new SettleClaimRequest(
                new BigDecimal("800.00"), "REF-1", "Paid", "idem-sync-1"));
        assertEquals(ClaimStatus.SETTLED, submittedForSettle.getStatus());
        assertEquals("SETTLED", submittedForSettle.getWorkflowStatus());

        // 2. New flow transitionClaim(REJECTED) -> updates legacy status to REJECTED
        UUID rejectId = UUID.randomUUID();
        InsuranceClaim submittedForReject = InsuranceClaim.builder()
                .id(rejectId)
                .tenantId(tenantUuid)
                .branchId(new UUID(0L, 1L))
                .claimNumber("CLM-SYNC-02")
                .patientId(patientUuid)
                .policyNumber("****2222")
                .status(ClaimStatus.SUBMITTED)
                .workflowStatus("CLAIM_SUBMITTED")
                .claimedAmount(new BigDecimal("500.00"))
                .createdBy(new UUID(0L, 1L))
                .build();
        when(claimRepo.findByIdAndTenantId(rejectId, tenantUuid)).thenReturn(Optional.of(submittedForReject));

        insuranceService.transitionClaim(rejectId, new TransitionClaimRequest(
                "REJECTED", null, null, "Not covered", null, null, null));
        assertEquals(ClaimStatus.REJECTED, submittedForReject.getStatus());
        assertEquals("REJECTED", submittedForReject.getWorkflowStatus());

        // 3. Legacy reconcileClaim rejects coverage-backed claims with 409 Conflict
        submittedForSettle.setCoverageId(42L);
        HospitalDomainException covConflict = assertThrows(HospitalDomainException.class, () ->
                legacyService.reconcileClaim(claimId, new BigDecimal("500.00"), null, null));
        assertEquals(HttpStatus.CONFLICT, covConflict.getStatus());
        assertTrue(covConflict.getMessage().contains("/insurance/claims"));

        // 4. Legacy reconcileClaim on old claim (coverageId == null) updates workflowStatus & prevents second submission
        UUID legacyReconcileId = UUID.randomUUID();
        InsuranceClaim legacyTarget = InsuranceClaim.builder()
                .id(legacyReconcileId)
                .tenantId(tenantUuid)
                .branchId(new UUID(0L, 1L))
                .claimNumber("CLM-SYNC-03")
                .patientId(patientUuid)
                .policyNumber("****3333")
                .status(ClaimStatus.SUBMITTED)
                .workflowStatus("CLAIM_SUBMITTED")
                .claimedAmount(new BigDecimal("700.00"))
                .createdBy(new UUID(0L, 1L))
                .build();
        when(claimRepo.findByIdAndTenantId(legacyReconcileId, tenantUuid)).thenReturn(Optional.of(legacyTarget));

        legacyService.reconcileClaim(legacyReconcileId, new BigDecimal("600.00"), null, null);
        assertEquals(ClaimStatus.APPROVED, legacyTarget.getStatus());
        assertEquals("CLAIM_SUBMITTED", legacyTarget.getWorkflowStatus());
        assertThrows(HospitalDomainException.class, () ->
                insuranceService.transitionClaim(legacyReconcileId, new TransitionClaimRequest(
                        "CLAIM_SUBMITTED", null, null, null, null, null, null)));

        legacyService.reconcileClaim(legacyReconcileId, new BigDecimal("600.00"), new BigDecimal("600.00"), null);
        assertEquals(ClaimStatus.SETTLED, legacyTarget.getStatus());
        assertEquals("SETTLED", legacyTarget.getWorkflowStatus());

        legacyService.reconcileClaim(legacyReconcileId, null, null, "Legacy rejection reason");
        assertEquals(ClaimStatus.REJECTED, legacyTarget.getStatus());
        assertEquals("REJECTED", legacyTarget.getWorkflowStatus());
    }
}
