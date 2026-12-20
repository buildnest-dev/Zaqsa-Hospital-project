package com.zaqsa.hospital.testbooking.controller;

import com.zaqsa.hospital.testbooking.service.GuestTestBookingService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Map;

/**
 * Unauthenticated hospital-scoped diagnostic test catalog, guest OTP, guest booking, and tracking endpoints.
 * Tenant is always derived from the URL {slug}.
 */
@RestController
@RequestMapping({"/public/h/{slug}/tests", "/api/public/h/{slug}/tests"})
@RequiredArgsConstructor
public class PublicTestBookingController {

    private final GuestTestBookingService service;

    @GetMapping("/catalog")
    public ResponseEntity<Map<String, Object>> getCatalog(@PathVariable String slug) {
        return ResponseEntity.ok(service.getPublicCatalog(slug));
    }

    @PostMapping("/guest/otp")
    public ResponseEntity<Map<String, Object>> requestGuestOtp(
            @PathVariable String slug,
            @RequestBody GuestOtpBody body,
            HttpServletRequest req) {
        return ResponseEntity.ok(service.requestGuestOtp(
                slug,
                body != null ? body.name() : null,
                body != null ? body.phone() : null,
                body != null ? body.website() : null,
                req
        ));
    }

    @PostMapping("/guest/book")
    public ResponseEntity<Map<String, Object>> bookAsGuest(
            @PathVariable String slug,
            @RequestBody GuestBookBody body) {
        if (body == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Request body is required"));
        }
        Map<String, Object> created = service.bookAsGuest(
                slug,
                body.name(),
                body.phone(),
                body.otp(),
                body.catalogId(),
                body.bookingDate(),
                body.uhid(),
                body.notes(),
                body.website()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/guest/track")
    public ResponseEntity<Map<String, Object>> trackGuest(
            @PathVariable String slug,
            @RequestParam(required = false) String ref,
            @RequestParam(required = false) Integer token,
            @RequestParam String phone,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(service.trackGuestBooking(slug, ref, token, phone, date));
    }

    public record GuestOtpBody(
            String name,
            String phone,
            String website
    ) {
    }

    public record GuestBookBody(
            String name,
            String phone,
            String otp,
            Long catalogId,
            LocalDate bookingDate,
            String uhid,
            String notes,
            String website
    ) {
    }
}
