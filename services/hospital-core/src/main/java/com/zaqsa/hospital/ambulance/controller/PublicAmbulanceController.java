package com.zaqsa.hospital.ambulance.controller;

import com.zaqsa.hospital.ambulance.dto.AmbulanceDtos.PublicAmbulanceBookRequest;
import com.zaqsa.hospital.ambulance.dto.AmbulanceDtos.PublicAmbulanceOptionsResponse;
import com.zaqsa.hospital.ambulance.dto.AmbulanceDtos.PublicAmbulanceTrackDto;
import com.zaqsa.hospital.ambulance.service.AmbulanceService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * Unauthenticated multi-tenant public emergency ambulance booking and live tracking endpoints.
 */
@RestController
@RequiredArgsConstructor
@Tag(name = "Public Emergency Ambulance", description = "Public ambulance options, emergency booking, and live GPS tracking")
public class PublicAmbulanceController {

    private final AmbulanceService ambulanceService;

    @GetMapping({
            "/public/h/{slug}/ambulance/options",
            "/api/public/h/{slug}/ambulance/options"
    })
    @Operation(summary = "List hospital ambulance options (ICU, AC, Non-AC) by slug")
    public ResponseEntity<PublicAmbulanceOptionsResponse> getSlugOptions(
            @PathVariable String slug,
            HttpServletRequest req) {
        return ResponseEntity.ok(ambulanceService.getPublicOptions(req, slug));
    }

    @GetMapping({
            "/public/ambulance/options",
            "/api/public/ambulance/options"
    })
    @Operation(summary = "List default hospital ambulance options (ICU, AC, Non-AC)")
    public ResponseEntity<PublicAmbulanceOptionsResponse> getDefaultOptions(
            @RequestParam(required = false) String hospital,
            HttpServletRequest req) {
        return ResponseEntity.ok(ambulanceService.getPublicOptions(req, hospital));
    }

    @PostMapping({
            "/public/h/{slug}/ambulance/book",
            "/api/public/h/{slug}/ambulance/book"
    })
    @Operation(summary = "Book an emergency ambulance on a specific hospital portal")
    public ResponseEntity<PublicAmbulanceTrackDto> bookForSlug(
            @PathVariable String slug,
            @RequestBody PublicAmbulanceBookRequest body,
            HttpServletRequest req) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(ambulanceService.bookPublicAmbulance(req, slug, body));
    }

    @PostMapping({
            "/public/ambulance/book",
            "/api/public/ambulance/book"
    })
    @Operation(summary = "Book an emergency ambulance on the default hospital portal")
    public ResponseEntity<PublicAmbulanceTrackDto> bookDefault(
            @RequestParam(required = false) String hospital,
            @RequestBody PublicAmbulanceBookRequest body,
            HttpServletRequest req) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(ambulanceService.bookPublicAmbulance(req, hospital, body));
    }

    @GetMapping({
            "/public/h/{slug}/ambulance/track",
            "/api/public/h/{slug}/ambulance/track"
    })
    @Operation(summary = "Track an ambulance booking live by booking reference and caller phone")
    public ResponseEntity<PublicAmbulanceTrackDto> trackForSlug(
            @PathVariable String slug,
            @RequestParam String ref,
            @RequestParam String phone,
            HttpServletRequest req) {
        return ResponseEntity.ok(ambulanceService.trackPublicAmbulance(req, slug, ref, phone));
    }

    @GetMapping({
            "/public/ambulance/track",
            "/api/public/ambulance/track"
    })
    @Operation(summary = "Track an ambulance booking live on the default hospital portal")
    public ResponseEntity<PublicAmbulanceTrackDto> trackDefault(
            @RequestParam(required = false) String hospital,
            @RequestParam String ref,
            @RequestParam String phone,
            HttpServletRequest req) {
        return ResponseEntity.ok(ambulanceService.trackPublicAmbulance(req, hospital, ref, phone));
    }
}
