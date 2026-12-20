package com.zaqsa.hospital.testbooking.controller;

import com.zaqsa.hospital.testbooking.service.TestBookingService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * Staff-facing Test Appointment endpoints.
 * Tenant ID and actor identity/roles always come from the verified JWT context.
 */
@RestController
@RequestMapping({"/test-bookings", "/api/test-bookings"})
@RequiredArgsConstructor
public class StaffTestBookingController {

    private final TestBookingService service;

    @GetMapping("/catalog")
    public ResponseEntity<List<Map<String, Object>>> listCatalog() {
        return ResponseEntity.ok(service.listCatalogForStaff());
    }

    @GetMapping
    public ResponseEntity<List<Map<String, Object>>> listBookings(
            @RequestParam(defaultValue = "DIRECT") String source,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) String department) {
        return ResponseEntity.ok(service.listStaffBookings(source, date, department));
    }

    @PostMapping
    public ResponseEntity<Map<String, Object>> createWalkIn(@RequestBody WalkInBookingBody body) {
        Map<String, Object> created = service.createWalkInBooking(
                body.patientId(),
                body.uhid(),
                body.catalogId(),
                body.bookingDate(),
                body.notes()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PostMapping("/{id}/link-patient")
    public ResponseEntity<Map<String, Object>> linkPatient(
            @PathVariable Long id,
            @RequestBody LinkPatientBody body) {
        return ResponseEntity.ok(service.linkPatient(id, body.patientId(), body.uhid()));
    }

    @PostMapping("/{id}/check-in")
    public ResponseEntity<Map<String, Object>> checkIn(@PathVariable Long id) {
        return ResponseEntity.ok(service.checkInBooking(id));
    }

    @PostMapping("/{id}/start")
    public ResponseEntity<Map<String, Object>> start(@PathVariable Long id) {
        return ResponseEntity.ok(service.startBooking(id));
    }

    @PostMapping("/{id}/complete")
    public ResponseEntity<Map<String, Object>> complete(@PathVariable Long id) {
        return ResponseEntity.ok(service.completeBooking(id));
    }

    @PostMapping("/{id}/cancel")
    public ResponseEntity<Map<String, Object>> cancel(@PathVariable Long id) {
        return ResponseEntity.ok(service.cancelStaffBooking(id));
    }

    public record WalkInBookingBody(
            String patientId,
            String uhid,
            Long catalogId,
            LocalDate bookingDate,
            String notes
    ) {
    }

    public record LinkPatientBody(
            String patientId,
            String uhid
    ) {
    }
}
