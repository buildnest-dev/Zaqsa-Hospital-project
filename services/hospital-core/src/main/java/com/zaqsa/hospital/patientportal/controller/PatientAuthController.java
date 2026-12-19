package com.zaqsa.hospital.patientportal.controller;

import com.zaqsa.hospital.patientportal.service.PatientAuthService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/public/h/{slug}/patient", "/api/public/h/{slug}/patient"})
@RequiredArgsConstructor
public class PatientAuthController {

    private final PatientAuthService patientAuthService;

    @PostMapping("/otp/request")
    public ResponseEntity<Map<String, Object>> requestOtp(
            @PathVariable String slug,
            @RequestBody(required = false) Map<String, Object> body,
            HttpServletRequest req) {
        String uhid = body != null && body.get("uhid") != null ? String.valueOf(body.get("uhid")) : "";
        String phone = body != null && body.get("phone") != null ? String.valueOf(body.get("phone")) : "";
        return ResponseEntity.ok(patientAuthService.requestOtp(slug, uhid, phone, req));
    }

    @PostMapping("/otp/verify")
    public ResponseEntity<Map<String, Object>> verifyOtp(
            @PathVariable String slug,
            @RequestBody(required = false) Map<String, Object> body,
            HttpServletRequest req) {
        String uhid = body != null && body.get("uhid") != null ? String.valueOf(body.get("uhid")) : "";
        String phone = body != null && body.get("phone") != null ? String.valueOf(body.get("phone")) : "";
        String otp = body != null && body.get("otp") != null ? String.valueOf(body.get("otp")) : "";
        return ResponseEntity.ok(patientAuthService.verifyOtp(slug, uhid, phone, otp, req));
    }
}
