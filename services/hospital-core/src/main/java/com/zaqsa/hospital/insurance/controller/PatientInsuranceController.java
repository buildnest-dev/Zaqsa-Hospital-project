package com.zaqsa.hospital.insurance.controller;

import com.zaqsa.hospital.insurance.dto.InsuranceDtos.*;
import com.zaqsa.hospital.insurance.service.InsuranceService;
import com.zaqsa.hospital.patientportal.service.PatientPortalGuard;
import com.zaqsa.hospital.patientportal.service.PatientPortalGuard.PatientSession;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/patient", "/api/patient"})
@RequiredArgsConstructor
public class PatientInsuranceController {

    private final PatientPortalGuard guard;
    private final InsuranceService insuranceService;

    @GetMapping({"/insurance", "/h/{slug}/insurance"})
    public ResponseEntity<PatientInsuranceSummaryDto> getMyInsurance(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession session = guard.requireSession(req, slug);
        return ResponseEntity.ok(insuranceService.getPatientPortalSummary(session.tenant(), session.patient()));
    }

    @PostMapping({"/insurance", "/h/{slug}/insurance"})
    public ResponseEntity<CoverageDto> submitMyInsurance(
            @PathVariable(required = false) String slug,
            @RequestBody CoverageUpsertRequest request,
            HttpServletRequest req) {
        PatientSession session = guard.requireSession(req, slug);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(insuranceService.submitCoverageFromPatient(session.tenant(), session.patient(), request));
    }
}
