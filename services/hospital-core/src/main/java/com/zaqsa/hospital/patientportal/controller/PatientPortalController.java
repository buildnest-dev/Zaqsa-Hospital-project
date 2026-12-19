package com.zaqsa.hospital.patientportal.controller;

import com.zaqsa.hospital.patientportal.service.PatientPortalGuard;
import com.zaqsa.hospital.patientportal.service.PatientPortalGuard.PatientSession;
import com.zaqsa.hospital.patientportal.service.PatientPortalService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Read-only Patient Portal endpoints. Every endpoint resolves tenantId and patientId
 * exclusively from the verified PATIENT JWT and enforces hospital slug matching.
 */
@RestController
@RequestMapping({"/patient", "/api/patient"})
@RequiredArgsConstructor
public class PatientPortalController {

    private final PatientPortalGuard guard;
    private final PatientPortalService service;

    @GetMapping({"/profile", "/h/{slug}/profile"})
    public ResponseEntity<Map<String, Object>> getProfile(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getProfile(s.tenant(), s.patient()));
    }

    @GetMapping({"/queue", "/h/{slug}/queue"})
    public ResponseEntity<Map<String, Object>> getQueue(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getTodayQueue(s.tenant(), s.patient()));
    }

    @GetMapping({"/appointments", "/h/{slug}/appointments"})
    public ResponseEntity<Map<String, Object>> getAppointments(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getAppointments(s.tenant(), s.patient()));
    }

    @GetMapping({"/reports", "/h/{slug}/reports"})
    public ResponseEntity<Map<String, Object>> getReports(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getReports(s.tenant(), s.patient()));
    }

    @GetMapping({"/reports/lab/{id}", "/h/{slug}/reports/lab/{id}"})
    public ResponseEntity<Map<String, Object>> getLabReportDetail(
            @PathVariable(required = false) String slug,
            @PathVariable Long id,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getLabReportDetail(s.tenant(), s.patient(), id, req));
    }

    @GetMapping({"/reports/radiology/{id}", "/h/{slug}/reports/radiology/{id}"})
    public ResponseEntity<Map<String, Object>> getRadiologyReportDetail(
            @PathVariable(required = false) String slug,
            @PathVariable Long id,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getRadiologyReportDetail(s.tenant(), s.patient(), id, req));
    }

    @GetMapping({"/prescriptions", "/h/{slug}/prescriptions"})
    public ResponseEntity<Map<String, Object>> getPrescriptions(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getPrescriptions(s.tenant(), s.patient()));
    }

    @GetMapping({"/visits", "/h/{slug}/visits"})
    public ResponseEntity<List<Map<String, Object>>> getVisits(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getVisits(s.tenant(), s.patient()));
    }

    @GetMapping({"/visits/{id}", "/h/{slug}/visits/{id}"})
    public ResponseEntity<Map<String, Object>> getVisitDetail(
            @PathVariable(required = false) String slug,
            @PathVariable UUID id,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getVisitDetail(s.tenant(), s.patient(), id, req));
    }

    @GetMapping({"/bills", "/h/{slug}/bills"})
    public ResponseEntity<List<Map<String, Object>>> getBills(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getBills(s.tenant(), s.patient()));
    }

    @GetMapping({"/bills/{id}", "/h/{slug}/bills/{id}"})
    public ResponseEntity<Map<String, Object>> getBillDetail(
            @PathVariable(required = false) String slug,
            @PathVariable UUID id,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.getBillDetail(s.tenant(), s.patient(), id));
    }
}
