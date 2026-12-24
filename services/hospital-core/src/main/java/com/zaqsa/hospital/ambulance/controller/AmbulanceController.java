package com.zaqsa.hospital.ambulance.controller;

import com.zaqsa.hospital.ambulance.dto.AmbulanceDtos.*;
import com.zaqsa.hospital.ambulance.service.AmbulanceService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * Staff & Ambulance Driver endpoints for fleet management, accepting requests,
 * and broadcasting live GPS location.
 */
@RestController
@RequestMapping("/ambulance")
@RequiredArgsConstructor
@Tag(name = "Ambulance Dispatch & Driver Console", description = "Ambulance fleet, incoming requests, driver acceptance, and live GPS updates")
public class AmbulanceController {

    private final AmbulanceService ambulanceService;

    @GetMapping("/fleet")
    @Operation(summary = "List active and standby ambulances for the logged-in hospital")
    public ResponseEntity<List<AmbulanceVehicleDto>> listFleet() {
        return ResponseEntity.ok(ambulanceService.listFleet());
    }

    @PostMapping("/fleet")
    @Operation(summary = "Register a new ambulance vehicle for the hospital")
    public ResponseEntity<AmbulanceVehicleDto> createAmbulance(@RequestBody AmbulanceCreateRequest body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ambulanceService.createAmbulance(body));
    }

    @PatchMapping("/fleet/{id}/status")
    @Operation(summary = "Update ambulance availability or maintenance status")
    public ResponseEntity<AmbulanceVehicleDto> updateVehicleStatus(
            @PathVariable Long id,
            @RequestBody AmbulanceStatusUpdateRequest body) {
        return ResponseEntity.ok(ambulanceService.updateVehicleStatus(id, body));
    }

    @GetMapping("/driver/trips")
    @Operation(summary = "List ambulance booking requests and active dispatches for this hospital")
    public ResponseEntity<List<StaffTripDto>> listDriverTrips(
            @RequestParam(required = false) String status) {
        return ResponseEntity.ok(ambulanceService.listDriverTrips(status));
    }

    @PostMapping("/driver/trips/{id}/accept")
    @Operation(summary = "Accept a patient ambulance request and share driver contact + initial location")
    public ResponseEntity<StaffTripDto> acceptTrip(
            @PathVariable Long id,
            @RequestBody(required = false) AcceptTripRequest body) {
        return ResponseEntity.ok(ambulanceService.acceptTrip(id, body));
    }

    @PostMapping("/driver/trips/{id}/location")
    @Operation(summary = "Broadcast live ambulance GPS coordinates for an active trip")
    public ResponseEntity<StaffTripDto> updateTripLocation(
            @PathVariable Long id,
            @RequestBody UpdateLocationRequest body) {
        return ResponseEntity.ok(ambulanceService.updateTripLocation(id, body));
    }

    @PostMapping("/driver/trips/{id}/status")
    @Operation(summary = "Advance or cancel an ambulance trip status")
    public ResponseEntity<StaffTripDto> updateTripStatus(
            @PathVariable Long id,
            @RequestBody UpdateTripStatusRequest body) {
        return ResponseEntity.ok(ambulanceService.updateTripStatus(id, body));
    }
}
