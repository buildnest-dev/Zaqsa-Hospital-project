package com.zaqsa.hospital.insurance.controller;

import com.zaqsa.hospital.insurance.dto.InsuranceDtos.*;
import com.zaqsa.hospital.insurance.entity.CoverageAccessLog;
import com.zaqsa.hospital.insurance.service.InsuranceService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping({"/insurance", "/api/insurance"})
@RequiredArgsConstructor
public class InsuranceController {

    private final InsuranceService insuranceService;

    @GetMapping("/patients/{patientId}/coverages")
    public ResponseEntity<List<CoverageDto>> listPatientCoverages(@PathVariable UUID patientId) {
        return ResponseEntity.ok(insuranceService.listPatientCoverages(patientId));
    }

    @PostMapping("/patients/{patientId}/coverages")
    public ResponseEntity<CoverageDto> createCoverage(
            @PathVariable UUID patientId,
            @RequestBody CoverageUpsertRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(insuranceService.createCoverageForStaff(patientId, request));
    }

    @GetMapping("/coverages/{id}")
    public ResponseEntity<CoverageDto> getCoverage(@PathVariable Long id) {
        return ResponseEntity.ok(insuranceService.getCoverage(id));
    }

    @PutMapping("/coverages/{id}")
    public ResponseEntity<CoverageDto> updateCoverage(
            @PathVariable Long id,
            @RequestBody CoverageUpsertRequest request) {
        return ResponseEntity.ok(insuranceService.updateCoverage(id, request));
    }

    @PostMapping("/coverages/{id}/verify")
    public ResponseEntity<CoverageDto> verifyCoverage(
            @PathVariable Long id,
            @RequestBody VerifyCoverageRequest request) {
        return ResponseEntity.ok(insuranceService.verifyCoverage(id, request));
    }

    @PostMapping("/coverages/{id}/reveal")
    public ResponseEntity<CoverageRevealDto> revealCoverageNumber(@PathVariable Long id) {
        return ResponseEntity.ok(insuranceService.revealCoverageNumber(id));
    }

    @GetMapping("/coverages/{id}/logs")
    public ResponseEntity<List<CoverageAccessLog>> listCoverageLogs(@PathVariable Long id) {
        return ResponseEntity.ok(insuranceService.listCoverageLogs(id));
    }

    @GetMapping("/patients/{patientId}/claims")
    public ResponseEntity<List<InsuranceClaimDto>> listPatientClaims(@PathVariable UUID patientId) {
        return ResponseEntity.ok(insuranceService.listClaims(null, patientId));
    }

    @GetMapping("/claims")
    public ResponseEntity<List<InsuranceClaimDto>> listClaims(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) UUID patientId) {
        return ResponseEntity.ok(insuranceService.listClaims(status, patientId));
    }

    @GetMapping("/claims/{id}")
    public ResponseEntity<InsuranceClaimDto> getClaim(@PathVariable UUID id) {
        return ResponseEntity.ok(insuranceService.getClaim(id));
    }

    @PostMapping("/claims")
    public ResponseEntity<InsuranceClaimDto> createClaim(@RequestBody CreateClaimRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(insuranceService.createClaim(request));
    }

    @PostMapping("/claims/{id}/transition")
    public ResponseEntity<InsuranceClaimDto> transitionClaim(
            @PathVariable UUID id,
            @RequestBody TransitionClaimRequest request) {
        return ResponseEntity.ok(insuranceService.transitionClaim(id, request));
    }

    @PostMapping("/claims/{id}/settle")
    public ResponseEntity<InsuranceClaimDto> settleClaim(
            @PathVariable UUID id,
            @RequestBody SettleClaimRequest request) {
        return ResponseEntity.ok(insuranceService.settleClaim(id, request));
    }

    @PostMapping("/claims/{id}/reject")
    public ResponseEntity<InsuranceClaimDto> rejectClaim(
            @PathVariable UUID id,
            @RequestBody TransitionClaimRequest request) {
        TransitionClaimRequest rejectReq = new TransitionClaimRequest(
                "REJECTED",
                null,
                null,
                request.rejectionReason(),
                request.referenceNumber(),
                request.notes(),
                null
        );
        return ResponseEntity.ok(insuranceService.transitionClaim(id, rejectReq));
    }

    @GetMapping("/invoices/{invoiceId}/split")
    public ResponseEntity<InvoiceSplitDto> getInvoiceSplit(@PathVariable UUID invoiceId) {
        return ResponseEntity.ok(insuranceService.getInvoiceSplit(invoiceId));
    }
}
