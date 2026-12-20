package com.zaqsa.hospital.testbooking.controller;

import com.zaqsa.hospital.patientportal.service.PatientPortalGuard;
import com.zaqsa.hospital.patientportal.service.PatientPortalGuard.PatientSession;
import com.zaqsa.hospital.testbooking.service.TestBookingService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * Patient-facing Test Appointment endpoints.
 * Always resolves tenantId and patientId exclusively from the verified PATIENT JWT
 * and enforces hospital slug matching via PatientPortalGuard.
 */
@RestController
@RequestMapping({"/patient/tests", "/api/patient/tests"})
@RequiredArgsConstructor
public class PatientTestBookingController {

    private final PatientPortalGuard guard;
    private final TestBookingService service;

    @GetMapping({"/catalog", "/h/{slug}/catalog"})
    public ResponseEntity<List<Map<String, Object>>> getCatalog(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.listCatalogForPatient(s.tenant()));
    }

    @GetMapping({"/bookings", "/h/{slug}/bookings"})
    public ResponseEntity<Map<String, Object>> getBookings(
            @PathVariable(required = false) String slug,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.listPatientBookings(s.tenant(), s.patient()));
    }

    @PostMapping({"/bookings", "/h/{slug}/bookings"})
    public ResponseEntity<Map<String, Object>> bookTest(
            @PathVariable(required = false) String slug,
            @RequestBody BookTestBody body,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        Map<String, Object> created = service.bookForPatient(
                s.tenant(),
                s.patient(),
                body.catalogId(),
                body.bookingDate(),
                body.notes()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PostMapping({"/bookings/{id}/cancel", "/h/{slug}/bookings/{id}/cancel"})
    public ResponseEntity<Map<String, Object>> cancelBooking(
            @PathVariable(required = false) String slug,
            @PathVariable Long id,
            HttpServletRequest req) {
        PatientSession s = guard.requireSession(req, slug);
        return ResponseEntity.ok(service.cancelForPatient(s.tenant(), s.patient(), id));
    }

    public record BookTestBody(Long catalogId, LocalDate bookingDate, String notes) {
    }
}
