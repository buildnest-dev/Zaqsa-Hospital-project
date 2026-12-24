package com.zaqsa.hospital.insurance.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.billing.entity.ClaimStatus;
import com.zaqsa.hospital.billing.entity.InsuranceClaim;
import com.zaqsa.hospital.billing.entity.Invoice;
import com.zaqsa.hospital.billing.entity.InvoiceStatus;
import com.zaqsa.hospital.billing.entity.Payment;
import com.zaqsa.hospital.billing.entity.PaymentMethod;
import com.zaqsa.hospital.billing.dto.PaymentDto;
import com.zaqsa.hospital.billing.dto.PaymentRequest;
import com.zaqsa.hospital.billing.repository.InsuranceClaimRepository;
import com.zaqsa.hospital.billing.repository.InvoiceRepository;
import com.zaqsa.hospital.billing.repository.PaymentRepository;
import com.zaqsa.hospital.billing.service.PaymentService;
import com.zaqsa.hospital.emr.entity.Encounter;
import com.zaqsa.hospital.emr.repository.EncounterRepository;
import com.zaqsa.hospital.insurance.dto.InsuranceDtos.*;
import com.zaqsa.hospital.insurance.entity.CoverageAccessLog;
import com.zaqsa.hospital.insurance.entity.PatientCoverage;
import com.zaqsa.hospital.insurance.repository.CoverageAccessLogRepository;
import com.zaqsa.hospital.insurance.repository.PatientCoverageRepository;
import com.zaqsa.hospital.ipd.entity.Admission;
import com.zaqsa.hospital.ipd.repository.AdmissionRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.TenantContext;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class InsuranceService {

    public static final String MANUAL_NOTICE =
            "Not verified with NHA or the insurer system. Hospital manual verification only.";

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final Pattern NUMBER_PATTERN = Pattern.compile("^[A-Za-z0-9-]{6,30}$");
    private static final Pattern AADHAAR_12_DIGITS = Pattern.compile("^\\d{12}$");

    private static final Set<String> COVERAGE_TYPES = Set.of(
            "AYUSHMAN_BHARAT",
            "PRIVATE_INSURANCE",
            "OTHER_GOVT_SCHEME"
    );

    private static final Set<String> RELATIONSHIPS = Set.of(
            "SELF", "SPOUSE", "CHILD", "PARENT", "DEPENDENT", "OTHER"
    );

    private static final Set<String> VERIFY_TARGET_STATUSES = Set.of(
            "VERIFIED_MANUALLY", "REJECTED", "EXPIRED", "UNVERIFIED"
    );

    private static final Set<String> ADMIN_ONLY_TARGET_STATUSES = Set.of(
            "SETTLED", "REJECTED", "PREAUTH_REJECTED"
    );

    private static final Map<String, Set<String>> ALLOWED_TRANSITIONS = Map.ofEntries(
            Map.entry("DRAFT", Set.of("PREAUTH_SUBMITTED", "CLAIM_SUBMITTED", "CANCELLED")),
            Map.entry("PREAUTH_SUBMITTED", Set.of("PREAUTH_APPROVED", "PREAUTH_REJECTED", "QUERY_RAISED", "CANCELLED")),
            Map.entry("PREAUTH_APPROVED", Set.of("CLAIM_SUBMITTED", "QUERY_RAISED", "CANCELLED")),
            Map.entry("QUERY_RAISED", Set.of("PREAUTH_SUBMITTED", "PREAUTH_APPROVED", "PREAUTH_REJECTED", "CLAIM_SUBMITTED", "REJECTED", "CANCELLED")),
            Map.entry("CLAIM_SUBMITTED", Set.of("SETTLED", "REJECTED", "QUERY_RAISED")),
            Map.entry("PREAUTH_REJECTED", Set.of()),
            Map.entry("SETTLED", Set.of()),
            Map.entry("REJECTED", Set.of()),
            Map.entry("CANCELLED", Set.of())
    );

    private final PatientCoverageRepository coverageRepository;
    private final CoverageAccessLogRepository accessLogRepository;
    private final InsuranceClaimRepository claimRepository;
    private final PatientRepository patientRepository;
    private final InvoiceRepository invoiceRepository;
    private final PaymentRepository paymentRepository;
    private final PaymentService paymentService;
    private final AdmissionRepository admissionRepository;
    private final EncounterRepository encounterRepository;

    // -------------------------------------------------------------------------
    // Staff Coverage Operations
    // -------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public List<CoverageDto> listPatientCoverages(UUID patientId) {
        Long tenantId = requireTenantId();
        Patient patient = requirePatient(tenantId, patientId);
        return coverageRepository
                .findByTenantIdAndPatientIdOrderByCreatedAtDesc(tenantId, patient.getId().toString())
                .stream()
                .map(this::toCoverageDto)
                .toList();
    }

    @Transactional(readOnly = true)
    public CoverageDto getCoverage(Long coverageId) {
        Long tenantId = requireTenantId();
        PatientCoverage cov = requireCoverage(tenantId, coverageId);
        return toCoverageDto(cov);
    }

    @Transactional
    public CoverageDto createCoverageForStaff(UUID patientId, CoverageUpsertRequest req) {
        Long tenantId = requireTenantId();
        Patient patient = requirePatient(tenantId, patientId);
        String userId = requireUserId();
        return createCoverageInternal(tenantId, patient, req, "STAFF", userId);
    }

    @Transactional
    public CoverageDto updateCoverage(Long coverageId, CoverageUpsertRequest req) {
        Long tenantId = requireTenantId();
        String userId = requireUserId();
        PatientCoverage cov = requireCoverage(tenantId, coverageId);

        if (req.coverageType() != null && !req.coverageType().isBlank()) {
            cov.setCoverageType(normalizeCoverageType(req.coverageType()));
        }
        if (req.providerName() != null && !req.providerName().isBlank()) {
            cov.setProviderName(req.providerName().trim());
        }
        if (req.cardOrPolicyNumber() != null && !req.cardOrPolicyNumber().isBlank()) {
            cov.setCardOrPolicyNumber(validateAndNormalizeNumber(req.cardOrPolicyNumber()));
        }
        if (req.policyHolderName() != null && !req.policyHolderName().isBlank()) {
            cov.setPolicyHolderName(req.policyHolderName().trim());
        }
        if (req.relationshipToPatient() != null && !req.relationshipToPatient().isBlank()) {
            cov.setRelationshipToPatient(normalizeRelationship(req.relationshipToPatient()));
        }
        cov.setValidFrom(req.validFrom());
        cov.setValidTo(req.validTo());
        cov.setSumInsured(normalizeOptionalMoney(req.sumInsured(), "sumInsured"));

        // Any edit to policy number resets manual verification unless already rejected/expired and re-verified explicitly
        if (req.cardOrPolicyNumber() != null && !req.cardOrPolicyNumber().isBlank()) {
            cov.setVerificationStatus("UNVERIFIED");
            cov.setVerifiedBy(null);
            cov.setVerifiedAt(null);
            cov.setVerificationNote(null);
        }

        validateDateRange(cov.getValidFrom(), cov.getValidTo());
        PatientCoverage saved = coverageRepository.save(cov);
        logAccess(tenantId, userId, saved.getPatientId(), saved.getId(), "UPDATE");
        return toCoverageDto(saved);
    }

    @Transactional
    public CoverageDto verifyCoverage(Long coverageId, VerifyCoverageRequest req) {
        Long tenantId = requireTenantId();
        String userId = requireUserId();
        PatientCoverage cov = requireCoverage(tenantId, coverageId);

        String targetStatus = (req.status() == null || req.status().isBlank())
                ? "VERIFIED_MANUALLY"
                : req.status().trim().toUpperCase(Locale.ROOT);
        if (!VERIFY_TARGET_STATUSES.contains(targetStatus)) {
            throw badRequest("Invalid verification status: " + targetStatus);
        }

        String note = req.verificationNote() == null ? "" : req.verificationNote().trim();
        if (note.length() < 4) {
            throw badRequest("A verification note is required (for example: 'Checked on official portal' or 'Confirmed by phone with insurer').");
        }

        if ("VERIFIED_MANUALLY".equals(targetStatus) && cov.getValidTo() != null && cov.getValidTo().isBefore(LocalDate.now(IST))) {
            throw badRequest("Cannot verify an expired coverage (validTo is in the past).");
        }

        cov.setVerificationStatus(targetStatus);
        cov.setVerificationNote(note.length() > 500 ? note.substring(0, 500) : note);
        cov.setVerifiedBy(userId);
        cov.setVerifiedAt(LocalDateTime.now(IST));
        PatientCoverage saved = coverageRepository.save(cov);
        logAccess(tenantId, userId, saved.getPatientId(), saved.getId(), "VERIFY");
        return toCoverageDto(saved);
    }

    @Transactional
    public CoverageRevealDto revealCoverageNumber(Long coverageId) {
        Long tenantId = requireTenantId();
        String userId = requireUserId();
        PatientCoverage cov = requireCoverage(tenantId, coverageId);
        LocalDateTime now = LocalDateTime.now(IST);
        logAccess(tenantId, userId, cov.getPatientId(), cov.getId(), "VIEW_FULL_NUMBER");
        return new CoverageRevealDto(
                cov.getId(),
                cov.getPatientId(),
                cov.getCoverageType(),
                cov.getProviderName(),
                cov.getCardOrPolicyNumber(),
                maskNumber(cov.getCardOrPolicyNumber()),
                now
        );
    }

    @Transactional(readOnly = true)
    public List<CoverageAccessLog> listCoverageLogs(Long coverageId) {
        Long tenantId = requireTenantId();
        requireCoverage(tenantId, coverageId);
        return accessLogRepository.findByTenantIdAndCoverageIdOrderByCreatedAtDesc(tenantId, coverageId);
    }

    // -------------------------------------------------------------------------
    // Staff Claim Operations
    // -------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public List<InsuranceClaimDto> listClaims(String statusFilter, UUID patientIdFilter) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);

        List<InsuranceClaim> claims = patientIdFilter != null
                ? claimRepository.findByTenantIdAndPatientIdOrderByCreatedAtDesc(tenantUuid, patientIdFilter)
                : claimRepository.findByTenantIdOrderByCreatedAtDesc(tenantUuid);

        String normStatus = statusFilter != null && !statusFilter.isBlank()
                ? statusFilter.trim().toUpperCase(Locale.ROOT)
                : null;

        return claims.stream()
                .filter(c -> normStatus == null || "ALL".equals(normStatus) || effectiveWorkflowStatus(c).equals(normStatus))
                .map(c -> toClaimDto(tenantId, tenantUuid, c))
                .toList();
    }

    @Transactional(readOnly = true)
    public InsuranceClaimDto getClaim(UUID claimId) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);
        InsuranceClaim claim = claimRepository.findByIdAndTenantId(claimId, tenantUuid)
                .orElseThrow(() -> notFound("Claim not found: " + claimId));
        return toClaimDto(tenantId, tenantUuid, claim);
    }

    @Transactional
    public InsuranceClaimDto createClaim(CreateClaimRequest req) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);
        String userId = requireUserId();

        if (req.coverageId() == null) {
            throw badRequest("coverageId is required");
        }

        PatientCoverage cov = requireCoverage(tenantId, req.coverageId());
        UUID patientUuid = parseUuidOrBadRequest(req.patientId() != null ? req.patientId() : cov.getPatientId(), "patientId");
        Patient patient = requirePatient(tenantId, patientUuid);
        if (!cov.getPatientId().equals(patient.getId().toString())) {
            throw badRequest("Selected coverage does not belong to this patient");
        }

        String effCovStatus = effectiveCoverageStatus(cov);
        if ("EXPIRED".equals(effCovStatus) || "REJECTED".equals(effCovStatus)) {
            throw badRequest("Cannot create a claim on an " + effCovStatus.toLowerCase(Locale.ROOT) + " coverage");
        }

        BigDecimal requested = requirePositiveMoney(req.requestedAmount(), "requestedAmount");

        Invoice invoice = null;
        if (req.invoiceId() != null && !req.invoiceId().isBlank()) {
            UUID invoiceUuid = parseUuidOrBadRequest(req.invoiceId(), "invoiceId");
            invoice = invoiceRepository.findByIdAndTenantId(invoiceUuid, tenantUuid)
                    .orElseThrow(() -> notFound("Invoice not found: " + invoiceUuid));
            if (!patient.getId().equals(invoice.getPatientId())) {
                throw badRequest("Invoice does not belong to this patient");
            }
            if (invoice.getStatus() == InvoiceStatus.CANCELLED) {
                throw badRequest("Cannot create a claim on a cancelled invoice");
            }
            if (requested.compareTo(invoice.getNetAmount()) > 0) {
                throw badRequest("Requested amount exceeds invoice net amount (" + invoice.getNetAmount() + ")");
            }
        }

        String admissionIdStr = null;
        if (req.admissionId() != null && !req.admissionId().isBlank()) {
            UUID admUuid = parseUuidOrBadRequest(req.admissionId(), "admissionId");
            Admission adm = admissionRepository.findByIdAndTenantId(admUuid, String.valueOf(tenantId))
                    .orElseThrow(() -> notFound("Admission not found: " + admUuid));
            if (!patient.getId().equals(adm.getPatientId())) {
                throw badRequest("Admission does not belong to this patient");
            }
            admissionIdStr = adm.getId().toString();
        }

        String encounterIdStr = null;
        if (req.encounterId() != null && !req.encounterId().isBlank()) {
            UUID encUuid = parseUuidOrBadRequest(req.encounterId(), "encounterId");
            Encounter enc = encounterRepository.findByIdAndTenantId(encUuid, String.valueOf(tenantId))
                    .orElseThrow(() -> notFound("Encounter not found: " + encUuid));
            if (enc.getPatientId() != null && !patient.getId().equals(enc.getPatientId())) {
                throw badRequest("Encounter does not belong to this patient");
            }
            encounterIdStr = enc.getId().toString();
        } else if (invoice != null && invoice.getEncounterId() != null) {
            encounterIdStr = invoice.getEncounterId().toString();
        }

        boolean submitNow = Boolean.TRUE.equals(req.submitPreauth());
        String initialWorkflow = submitNow ? "PREAUTH_SUBMITTED" : "DRAFT";
        ClaimStatus legacyStatus = toLegacyClaimStatus(initialWorkflow);

        BigDecimal baseTotal = invoice != null ? invoice.getNetAmount() : requested;
        BigDecimal patientPayable = computePatientPayable(baseTotal, BigDecimal.ZERO);

        String claimNumber = "CLM-" + LocalDateTime.now(IST).format(DateTimeFormatter.ofPattern("yyyyMMdd"))
                + "-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.ROOT);

        InsuranceClaim claim = InsuranceClaim.builder()
                .tenantId(tenantUuid)
                .branchId(resolveBranchUuid())
                .claimNumber(claimNumber)
                .invoiceId(invoice != null ? invoice.getId() : null)
                .patientId(patient.getId())
                .payerId(null)
                .coverageId(cov.getId())
                .admissionId(admissionIdStr)
                .encounterId(encounterIdStr)
                .policyNumber(maskNumber(cov.getCardOrPolicyNumber()))
                .policyVerified("VERIFIED_MANUALLY".equals(effCovStatus))
                .status(legacyStatus)
                .workflowStatus(initialWorkflow)
                .claimedAmount(requested)
                .patientPayableAmount(patientPayable)
                .referenceNumber(trimToNull(req.referenceNumber(), 128))
                .notes(trimToNull(req.notes(), 1000))
                .submittedAt(submitNow ? LocalDateTime.now(IST) : null)
                .createdBy(toActorUuid(userId))
                .build();

        InsuranceClaim saved = claimRepository.save(claim);
        return toClaimDto(tenantId, tenantUuid, saved);
    }

    @Transactional
    public InsuranceClaimDto transitionClaim(UUID claimId, TransitionClaimRequest req) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);
        InsuranceClaim claim = claimRepository.findByIdAndTenantId(claimId, tenantUuid)
                .orElseThrow(() -> notFound("Claim not found: " + claimId));

        if (req.status() == null || req.status().isBlank()) {
            throw badRequest("Target status is required");
        }
        String target = req.status().trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_TRANSITIONS.containsKey(target)) {
            throw badRequest("Unsupported claim status: " + target);
        }

        if (ADMIN_ONLY_TARGET_STATUSES.contains(target) && !isHospitalAdmin()) {
            throw forbidden("Only HOSPITAL_ADMIN can move a claim to " + target);
        }

        if ("SETTLED".equals(target)) {
            return settleClaim(claimId, new SettleClaimRequest(
                    req.settledAmount(),
                    req.referenceNumber(),
                    req.notes(),
                    req.idempotencyKey()
            ));
        }

        String current = effectiveWorkflowStatus(claim);
        Set<String> allowed = ALLOWED_TRANSITIONS.getOrDefault(current, Set.of());
        if (!allowed.contains(target)) {
            throw badRequest("Invalid status transition from " + current + " to " + target);
        }

        BigDecimal approved = req.approvedAmount() != null
                ? requireNonNegativeMoney(req.approvedAmount(), "approvedAmount")
                : claim.getApprovedAmount();
        if (req.settledAmount() != null) {
            BigDecimal s = requireNonNegativeMoney(req.settledAmount(), "settledAmount");
            if (s.compareTo(BigDecimal.ZERO) > 0) {
                throw badRequest("settledAmount can only be recorded through settlement");
            }
        }

        if ("PREAUTH_APPROVED".equals(target)) {
            if (approved == null || approved.compareTo(BigDecimal.ZERO) <= 0) {
                approved = claim.getClaimedAmount();
            }
            if (approved.compareTo(claim.getClaimedAmount()) > 0) {
                throw badRequest("approvedAmount cannot exceed requestedAmount (" + claim.getClaimedAmount() + ")");
            }
            claim.setApprovedAmount(approved);
        } else if (approved != null) {
            if (approved.compareTo(claim.getClaimedAmount()) > 0) {
                throw badRequest("approvedAmount cannot exceed requestedAmount (" + claim.getClaimedAmount() + ")");
            }
            claim.setApprovedAmount(approved);
        }

        if ("PREAUTH_SUBMITTED".equals(target) || "CLAIM_SUBMITTED".equals(target)) {
            if (claim.getSubmittedAt() == null) {
                claim.setSubmittedAt(LocalDateTime.now(IST));
            }
        }

        if ("REJECTED".equals(target) || "PREAUTH_REJECTED".equals(target)) {
            String reason = trimToNull(req.rejectionReason(), 500);
            if (reason == null) {
                throw badRequest("rejectionReason is required when rejecting a claim or pre-authorization");
            }
            claim.setRejectionReason(reason);
            claim.setReconciledAt(LocalDateTime.now(IST));
        }

        if (req.referenceNumber() != null) {
            claim.setReferenceNumber(trimToNull(req.referenceNumber(), 128));
        }
        if (req.notes() != null) {
            claim.setNotes(trimToNull(req.notes(), 1000));
        }

        claim.setWorkflowStatus(target);
        claim.setStatus(toLegacyClaimStatus(target));

        Invoice invoice = claim.getInvoiceId() != null
                ? invoiceRepository.findByIdAndTenantId(claim.getInvoiceId(), tenantUuid).orElse(null)
                : null;
        BigDecimal baseTotal = invoice != null ? invoice.getNetAmount() : claim.getClaimedAmount();
        BigDecimal covered = ("REJECTED".equals(target) || "PREAUTH_REJECTED".equals(target) || "CANCELLED".equals(target))
                ? BigDecimal.ZERO
                : (claim.getApprovedAmount() != null ? claim.getApprovedAmount() : BigDecimal.ZERO);
        claim.setPatientPayableAmount(computePatientPayable(baseTotal, covered));

        InsuranceClaim saved = claimRepository.save(claim);
        return toClaimDto(tenantId, tenantUuid, saved);
    }

    @Transactional
    public InsuranceClaimDto settleClaim(UUID claimId, SettleClaimRequest req) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);
        String userId = requireUserId();

        if (!isHospitalAdmin()) {
            throw forbidden("Only HOSPITAL_ADMIN can settle an insurance claim");
        }

        InsuranceClaim claim = claimRepository.findByIdAndTenantId(claimId, tenantUuid)
                .orElseThrow(() -> notFound("Claim not found: " + claimId));

        String idempotencyKey = trimToNull(req.idempotencyKey(), 128);
        if (idempotencyKey == null) {
            idempotencyKey = "CLAIM-SETTLE-" + claim.getId();
        }

        String current = effectiveWorkflowStatus(claim);
        if ("SETTLED".equals(current)) {
            if (idempotencyKey.equals(claim.getSettlementIdempotencyKey())) {
                return toClaimDto(tenantId, tenantUuid, claim);
            }
            throw conflict("Claim is already settled");
        }

        if (!"CLAIM_SUBMITTED".equals(current)) {
            throw badRequest("Claim must be in CLAIM_SUBMITTED status before settlement (current: " + current + ")");
        }

        if (claim.getApprovedAmount() == null || claim.getApprovedAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw badRequest("Claim must have a positive approvedAmount before settlement");
        }

        BigDecimal settled = req.settledAmount() != null
                ? requirePositiveMoney(req.settledAmount(), "settledAmount")
                : claim.getApprovedAmount();
        if (settled.compareTo(claim.getApprovedAmount()) > 0) {
            throw badRequest("settledAmount (" + settled + ") cannot exceed approvedAmount (" + claim.getApprovedAmount() + ")");
        }

        String refNum = trimToNull(req.referenceNumber(), 128);
        if (refNum == null) {
            refNum = claim.getReferenceNumber() != null ? claim.getReferenceNumber() : claim.getClaimNumber();
        }

        Invoice invoice = null;
        if (claim.getInvoiceId() != null) {
            invoice = invoiceRepository.findByIdAndTenantId(claim.getInvoiceId(), tenantUuid)
                    .orElseThrow(() -> notFound("Linked invoice not found: " + claim.getInvoiceId()));
            if (invoice.getStatus() == InvoiceStatus.CANCELLED) {
                throw badRequest("Cannot settle claim on a cancelled invoice");
            }

            Payment existingPayment = paymentRepository
                    .findByTenantIdAndIdempotencyKey(tenantUuid, idempotencyKey)
                    .orElse(null);

            if (existingPayment == null) {
                if (settled.compareTo(invoice.getBalanceDue()) > 0) {
                    throw badRequest("settledAmount (" + settled + ") exceeds remaining invoice balanceDue ("
                            + invoice.getBalanceDue() + ")");
                }
                PaymentDto posted = paymentService.collectPayment(PaymentRequest.builder()
                        .branchId(claim.getBranchId())
                        .invoiceId(invoice.getId())
                        .idempotencyKey(idempotencyKey)
                        .amount(settled)
                        .paymentMethod(PaymentMethod.INSURANCE_SETTLEMENT)
                        .referenceNumber(refNum)
                        .notes("Insurance claim settlement for " + claim.getClaimNumber())
                        .receivedBy(toActorUuid(userId))
                        .build());
                claim.setSettledPaymentId(posted.getId().toString());
            } else {
                claim.setSettledPaymentId(existingPayment.getId().toString());
            }
        }

        BigDecimal baseTotal = invoice != null ? invoice.getNetAmount() : claim.getClaimedAmount();
        claim.setSettledAmount(settled);
        claim.setPatientPayableAmount(computePatientPayable(baseTotal, settled));
        claim.setReferenceNumber(refNum);
        if (req.notes() != null) {
            claim.setNotes(trimToNull(req.notes(), 1000));
        }
        claim.setSettlementIdempotencyKey(idempotencyKey);
        claim.setWorkflowStatus("SETTLED");
        claim.setStatus(ClaimStatus.SETTLED);
        claim.setReconciledAt(LocalDateTime.now(IST));

        InsuranceClaim saved = claimRepository.save(claim);
        return toClaimDto(tenantId, tenantUuid, saved);
    }

    @Transactional(readOnly = true)
    public InvoiceSplitDto getInvoiceSplit(UUID invoiceId) {
        Long tenantId = requireTenantId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);
        Invoice inv = invoiceRepository.findByIdAndTenantId(invoiceId, tenantUuid)
                .orElseThrow(() -> notFound("Invoice not found: " + invoiceId));
        return buildInvoiceSplit(tenantUuid, inv);
    }

    // -------------------------------------------------------------------------
    // Patient Portal Operations (tenant & patient strictly from JWT)
    // -------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public PatientInsuranceSummaryDto getPatientPortalSummary(Tenant tenant, Patient patient) {
        Long tenantId = tenant.getId();
        UUID tenantUuid = toBillingTenantUuid(tenantId);

        List<CoverageDto> coverages = coverageRepository
                .findByTenantIdAndPatientIdOrderByCreatedAtDesc(tenantId, patient.getId().toString())
                .stream()
                .map(this::toCoverageDto)
                .toList();

        List<InsuranceClaim> rawClaims = claimRepository
                .findByTenantIdAndPatientIdOrderByCreatedAtDesc(tenantUuid, patient.getId());

        List<PatientAdmissionClaimDto> claims = rawClaims.stream().map(c -> {
            PatientCoverage cov = c.getCoverageId() != null
                    ? coverageRepository.findByIdAndTenantId(c.getCoverageId(), tenantId).orElse(null)
                    : null;
            Invoice inv = c.getInvoiceId() != null
                    ? invoiceRepository.findByIdAndTenantId(c.getInvoiceId(), tenantUuid).orElse(null)
                    : null;
            return new PatientAdmissionClaimDto(
                    c.getId().toString(),
                    c.getClaimNumber(),
                    cov != null ? cov.getProviderName() : null,
                    cov != null ? cov.getCoverageType() : null,
                    cov != null ? maskNumber(cov.getCardOrPolicyNumber()) : maskNumber(c.getPolicyNumber()),
                    c.getAdmissionId(),
                    c.getEncounterId(),
                    inv != null ? inv.getInvoiceNumber() : null,
                    effectiveWorkflowStatus(c),
                    c.getClaimedAmount(),
                    c.getApprovedAmount(),
                    c.getSettledAmount(),
                    c.getPatientPayableAmount(),
                    c.getUpdatedAt()
            );
        }).toList();

        return new PatientInsuranceSummaryDto(MANUAL_NOTICE, coverages, claims);
    }

    @Transactional
    public CoverageDto submitCoverageFromPatient(Tenant tenant, Patient patient, CoverageUpsertRequest req) {
        return createCoverageInternal(
                tenant.getId(),
                patient,
                req,
                "PATIENT",
                patient.getId().toString()
        );
    }

    // -------------------------------------------------------------------------
    // Internal Helpers & Validation
    // -------------------------------------------------------------------------

    private CoverageDto createCoverageInternal(
            Long tenantId,
            Patient patient,
            CoverageUpsertRequest req,
            String submittedBy,
            String actorId) {

        String type = normalizeCoverageType(req.coverageType());
        String provider = req.providerName() == null ? "" : req.providerName().trim();
        if (provider.length() < 2 || provider.length() > 200) {
            throw badRequest("providerName must be between 2 and 200 characters");
        }
        String normalizedNumber = validateAndNormalizeNumber(req.cardOrPolicyNumber());
        String holder = req.policyHolderName() == null ? "" : req.policyHolderName().trim();
        if (holder.length() < 2 || holder.length() > 150) {
            throw badRequest("policyHolderName must be between 2 and 150 characters");
        }
        String rel = normalizeRelationship(req.relationshipToPatient());
        validateDateRange(req.validFrom(), req.validTo());
        BigDecimal sumInsured = normalizeOptionalMoney(req.sumInsured(), "sumInsured");

        PatientCoverage cov = PatientCoverage.builder()
                .tenantId(tenantId)
                .patientId(patient.getId().toString())
                .coverageType(type)
                .providerName(provider)
                .cardOrPolicyNumber(normalizedNumber)
                .policyHolderName(holder)
                .relationshipToPatient(rel)
                .validFrom(req.validFrom())
                .validTo(req.validTo())
                .sumInsured(sumInsured)
                .verificationStatus("UNVERIFIED")
                .submittedBy(submittedBy)
                .build();

        PatientCoverage saved = coverageRepository.save(cov);
        logAccess(tenantId, actorId, saved.getPatientId(), saved.getId(), "CREATE");
        return toCoverageDto(saved);
    }

    private CoverageDto toCoverageDto(PatientCoverage cov) {
        String effectiveStatus = effectiveCoverageStatus(cov);
        String label = switch (effectiveStatus) {
            case "VERIFIED_MANUALLY" -> "Verified manually";
            case "REJECTED" -> "Rejected";
            case "EXPIRED" -> "Expired";
            default -> "PATIENT".equalsIgnoreCase(cov.getSubmittedBy())
                    ? "Submitted by patient, not verified"
                    : "Not verified";
        };
        return new CoverageDto(
                cov.getId(),
                cov.getTenantId(),
                cov.getPatientId(),
                cov.getCoverageType(),
                cov.getProviderName(),
                maskNumber(cov.getCardOrPolicyNumber()),
                cov.getPolicyHolderName(),
                cov.getRelationshipToPatient(),
                cov.getValidFrom(),
                cov.getValidTo(),
                cov.getSumInsured(),
                effectiveStatus,
                cov.getVerifiedBy(),
                cov.getVerifiedAt(),
                cov.getVerificationNote(),
                cov.getSubmittedBy(),
                label,
                MANUAL_NOTICE,
                cov.getCreatedAt(),
                cov.getUpdatedAt()
        );
    }

    private InsuranceClaimDto toClaimDto(Long tenantId, UUID tenantUuid, InsuranceClaim c) {
        PatientCoverage cov = c.getCoverageId() != null
                ? coverageRepository.findByIdAndTenantId(c.getCoverageId(), tenantId).orElse(null)
                : null;
        Patient pat = patientRepository.findByIdAndTenantId(c.getPatientId(), String.valueOf(tenantId)).orElse(null);
        Invoice inv = c.getInvoiceId() != null
                ? invoiceRepository.findByIdAndTenantId(c.getInvoiceId(), tenantUuid).orElse(null)
                : null;
        InvoiceSplitDto split = inv != null ? buildInvoiceSplit(tenantUuid, inv) : null;
        String patName = pat == null ? null
                : (pat.getFirstName() + (pat.getLastName() != null && !pat.getLastName().isBlank() ? " " + pat.getLastName() : "")).trim();

        return new InsuranceClaimDto(
                c.getId().toString(),
                c.getClaimNumber(),
                c.getCoverageId(),
                cov != null ? cov.getCoverageType() : null,
                cov != null ? cov.getProviderName() : null,
                cov != null ? maskNumber(cov.getCardOrPolicyNumber()) : maskNumber(c.getPolicyNumber()),
                c.getPatientId().toString(),
                patName,
                pat != null ? pat.getUhid() : null,
                c.getAdmissionId(),
                c.getEncounterId(),
                inv != null ? inv.getId().toString() : null,
                inv != null ? inv.getInvoiceNumber() : null,
                effectiveWorkflowStatus(c),
                c.getStatus() != null ? c.getStatus().name() : null,
                c.getClaimedAmount(),
                c.getApprovedAmount(),
                c.getSettledAmount(),
                c.getPatientPayableAmount(),
                c.getRejectionReason(),
                c.getReferenceNumber(),
                c.getNotes(),
                c.getSettledPaymentId(),
                c.getSubmittedAt(),
                c.getReconciledAt(),
                c.getCreatedAt(),
                c.getUpdatedAt(),
                split
        );
    }

    private InvoiceSplitDto buildInvoiceSplit(UUID tenantUuid, Invoice inv) {
        List<Payment> payments = paymentRepository.findByTenantIdAndInvoiceIdOrderByCreatedAtAsc(tenantUuid, inv.getId());
        BigDecimal insurancePortion = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        BigDecimal patientPaidPortion = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

        for (Payment p : payments) {
            BigDecimal amt = p.getAmount() != null ? p.getAmount() : BigDecimal.ZERO;
            BigDecimal signed = p.isRefund() ? amt.negate() : amt;
            if (p.getPaymentMethod() == PaymentMethod.INSURANCE_SETTLEMENT) {
                insurancePortion = insurancePortion.add(signed);
            } else {
                patientPaidPortion = patientPaidPortion.add(signed);
            }
        }
        insurancePortion = insurancePortion.max(BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
        patientPaidPortion = patientPaidPortion.max(BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
        BigDecimal patientPayable = computePatientPayable(inv.getNetAmount(), insurancePortion);

        return new InvoiceSplitDto(
                inv.getId().toString(),
                inv.getInvoiceNumber(),
                inv.getStatus().name(),
                inv.getNetAmount().setScale(2, RoundingMode.HALF_UP),
                insurancePortion,
                patientPaidPortion,
                patientPayable,
                inv.getBalanceDue().setScale(2, RoundingMode.HALF_UP)
        );
    }

    private String effectiveCoverageStatus(PatientCoverage cov) {
        if ("REJECTED".equalsIgnoreCase(cov.getVerificationStatus())) {
            return "REJECTED";
        }
        if ("EXPIRED".equalsIgnoreCase(cov.getVerificationStatus())) {
            return "EXPIRED";
        }
        if (cov.getValidTo() != null && cov.getValidTo().isBefore(LocalDate.now(IST))) {
            return "EXPIRED";
        }
        return cov.getVerificationStatus();
    }

    private String effectiveWorkflowStatus(InsuranceClaim c) {
        if (c.getWorkflowStatus() != null && !c.getWorkflowStatus().isBlank()) {
            return c.getWorkflowStatus();
        }
        if (c.getStatus() == null) {
            return "DRAFT";
        }
        return switch (c.getStatus()) {
            case PRE_AUTH_REQUESTED -> "PREAUTH_SUBMITTED";
            case PRE_AUTH_APPROVED -> "PREAUTH_APPROVED";
            case PRE_AUTH_REJECTED -> "PREAUTH_REJECTED";
            case SUBMITTED, APPROVED, PARTIALLY_APPROVED -> "CLAIM_SUBMITTED";
            case UNDER_REVIEW -> "QUERY_RAISED";
            default -> c.getStatus().name();
        };
    }

    private ClaimStatus toLegacyClaimStatus(String workflowStatus) {
        return switch (workflowStatus) {
            case "PREAUTH_SUBMITTED" -> ClaimStatus.PRE_AUTH_REQUESTED;
            case "PREAUTH_APPROVED" -> ClaimStatus.PRE_AUTH_APPROVED;
            case "PREAUTH_REJECTED" -> ClaimStatus.PRE_AUTH_REJECTED;
            case "QUERY_RAISED" -> ClaimStatus.UNDER_REVIEW;
            case "CLAIM_SUBMITTED" -> ClaimStatus.SUBMITTED;
            case "SETTLED" -> ClaimStatus.SETTLED;
            case "REJECTED", "CANCELLED" -> ClaimStatus.REJECTED;
            default -> ClaimStatus.DRAFT;
        };
    }

    static String validateAndNormalizeNumber(String raw) {
        if (raw == null || raw.isBlank()) {
            throw badRequest("cardOrPolicyNumber is required");
        }
        String collapsed = raw.trim().replaceAll("\\s+", "");
        String noHyphens = collapsed.replace("-", "");
        if (AADHAAR_12_DIGITS.matcher(noHyphens).matches()) {
            throw badRequest("Aadhaar numbers (12 digits) must not be stored. Enter your Ayushman PM-JAY ID or policy number instead.");
        }
        if (!NUMBER_PATTERN.matcher(collapsed).matches()) {
            throw badRequest("Card or policy number must be 6 to 30 letters, digits, or hyphens");
        }
        return collapsed.toUpperCase(Locale.ROOT);
    }

    static String maskNumber(String raw) {
        if (raw == null || raw.isBlank()) {
            return "****";
        }
        String s = raw.trim();
        if (s.length() <= 4) {
            return "****";
        }
        return "****" + s.substring(s.length() - 4);
    }

    private String normalizeCoverageType(String raw) {
        if (raw == null || raw.isBlank()) {
            throw badRequest("coverageType is required");
        }
        String t = raw.trim().toUpperCase(Locale.ROOT);
        if (!COVERAGE_TYPES.contains(t)) {
            throw badRequest("Invalid coverageType. Allowed: AYUSHMAN_BHARAT, PRIVATE_INSURANCE, OTHER_GOVT_SCHEME");
        }
        return t;
    }

    private String normalizeRelationship(String raw) {
        if (raw == null || raw.isBlank()) {
            return "SELF";
        }
        String r = raw.trim().toUpperCase(Locale.ROOT);
        if (!RELATIONSHIPS.contains(r)) {
            throw badRequest("Invalid relationshipToPatient");
        }
        return r;
    }

    private void validateDateRange(LocalDate from, LocalDate to) {
        if (from != null && to != null && to.isBefore(from)) {
            throw badRequest("validTo cannot be before validFrom");
        }
    }

    private BigDecimal normalizeOptionalMoney(BigDecimal val, String field) {
        if (val == null) {
            return null;
        }
        if (val.compareTo(BigDecimal.ZERO) < 0) {
            throw badRequest(field + " cannot be negative");
        }
        return val.setScale(2, RoundingMode.HALF_UP);
    }

    private BigDecimal requirePositiveMoney(BigDecimal val, String field) {
        if (val == null || val.compareTo(BigDecimal.ZERO) <= 0) {
            throw badRequest(field + " must be greater than zero");
        }
        return val.setScale(2, RoundingMode.HALF_UP);
    }

    private BigDecimal requireNonNegativeMoney(BigDecimal val, String field) {
        if (val == null || val.compareTo(BigDecimal.ZERO) < 0) {
            throw badRequest(field + " cannot be negative");
        }
        return val.setScale(2, RoundingMode.HALF_UP);
    }

    private BigDecimal computePatientPayable(BigDecimal invoiceTotal, BigDecimal covered) {
        BigDecimal total = invoiceTotal != null ? invoiceTotal : BigDecimal.ZERO;
        BigDecimal cov = covered != null ? covered : BigDecimal.ZERO;
        return total.subtract(cov).max(BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
    }

    private void logAccess(Long tenantId, String userId, String patientId, Long coverageId, String action) {
        accessLogRepository.save(CoverageAccessLog.builder()
                .tenantId(tenantId)
                .userId(userId)
                .patientId(patientId)
                .coverageId(coverageId)
                .action(action)
                .build());
    }

    private Patient requirePatient(Long tenantId, UUID patientId) {
        return patientRepository.findByIdAndTenantId(patientId, String.valueOf(tenantId))
                .orElseThrow(() -> notFound("Patient not found: " + patientId));
    }

    private PatientCoverage requireCoverage(Long tenantId, Long coverageId) {
        return coverageRepository.findByIdAndTenantId(coverageId, tenantId)
                .orElseThrow(() -> notFound("Coverage not found: " + coverageId));
    }

    private Long requireTenantId() {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || ctx.tenantId() == null) {
            throw forbidden("Missing authenticated tenant context");
        }
        return ctx.tenantId();
    }

    private String requireUserId() {
        TenantContext ctx = TenantContext.get();
        return ctx != null && ctx.userId() != null && !ctx.userId().isBlank() ? ctx.userId() : "0";
    }

    private boolean isHospitalAdmin() {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || ctx.roles() == null) {
            return false;
        }
        return ctx.roles().stream().anyMatch(r -> "HOSPITAL_ADMIN".equalsIgnoreCase(r));
    }

    private UUID toBillingTenantUuid(Long tenantId) {
        return new UUID(0L, tenantId);
    }

    private UUID resolveBranchUuid() {
        TenantContext ctx = TenantContext.get();
        long branchId = (ctx != null && ctx.branchId() != null) ? ctx.branchId() : 1L;
        return new UUID(0L, branchId);
    }

    private UUID toActorUuid(String userId) {
        if (userId != null && userId.matches("\\d+")) {
            return new UUID(0L, Long.parseLong(userId));
        }
        try {
            return UUID.fromString(userId);
        } catch (Exception ignored) {
            return UUID.nameUUIDFromBytes((userId == null ? "0" : userId).getBytes(StandardCharsets.UTF_8));
        }
    }

    private UUID parseUuidOrBadRequest(String raw, String field) {
        if (raw == null || raw.isBlank()) {
            throw badRequest(field + " is required");
        }
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException ex) {
            throw badRequest("Invalid UUID for " + field);
        }
    }

    private String trimToNull(String val, int maxLen) {
        if (val == null || val.isBlank()) {
            return null;
        }
        String t = val.trim();
        return t.length() > maxLen ? t.substring(0, maxLen) : t;
    }

    private static HospitalDomainException badRequest(String msg) {
        return new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", msg);
    }

    private static HospitalDomainException notFound(String msg) {
        return new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", msg);
    }

    private static HospitalDomainException forbidden(String msg) {
        return new HospitalDomainException(HttpStatus.FORBIDDEN, "Forbidden", msg);
    }

    private static HospitalDomainException conflict(String msg) {
        return new HospitalDomainException(HttpStatus.CONFLICT, "Conflict", msg);
    }
}
