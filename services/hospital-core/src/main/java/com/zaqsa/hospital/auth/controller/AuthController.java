package com.zaqsa.hospital.auth.controller;

import com.zaqsa.hospital.auth.dto.*;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.auth.repository.UserRepository;
import com.zaqsa.hospital.auth.service.AuthService;
import com.zaqsa.hospital.auth.service.MfaService;
import com.zaqsa.hospital.auth.service.SubscriptionService;
import com.zaqsa.hospital.shared.security.TenantGuard;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/auth")
@RequiredArgsConstructor
@Tag(name = "Authentication", description = "Endpoints for login, logout, token refresh, user registration, MFA & entitlements")
public class AuthController {

    private static final String BEARER_PREFIX = "Bearer ";

    private final AuthService authService;
    private final MfaService mfaService;
    private final SubscriptionService subscriptionService;
    private final UserRepository userRepository;
    private final TenantGuard tenantGuard;

    @PostMapping("/login")
    @Operation(summary = "Authenticate user and issue JWT + refresh token")
    public ResponseEntity<LoginResponse> login(
            @Valid @RequestBody LoginRequest request,
            HttpServletRequest httpRequest) {
        String ipAddress = extractClientIp(httpRequest);
        return ResponseEntity.ok(authService.login(request, ipAddress));
    }

    @PostMapping("/logout")
    @Operation(summary = "Blacklist current JWT in Redis and revoke refresh token")
    public ResponseEntity<Map<String, String>> logout(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
            @RequestBody(required = false) RefreshRequest refreshRequest) {
        String accessToken = null;
        if (authHeader != null && authHeader.startsWith(BEARER_PREFIX)) {
            accessToken = authHeader.substring(BEARER_PREFIX.length()).trim();
        }
        String refreshToken = refreshRequest != null ? refreshRequest.getRefreshToken() : null;
        authService.logout(accessToken, refreshToken);
        return ResponseEntity.ok(Map.of("message", "Logged out successfully"));
    }

    @PostMapping("/refresh")
    @Operation(summary = "Rotate refresh token and issue new access token")
    public ResponseEntity<LoginResponse> refresh(
            @Valid @RequestBody RefreshRequest request,
            HttpServletRequest httpRequest) {
        String ipAddress = extractClientIp(httpRequest);
        return ResponseEntity.ok(authService.refresh(request, ipAddress));
    }

    @PostMapping("/register")
    @Operation(summary = "Register a new user in a tenant")
    public ResponseEntity<UserDto> register(@Valid @RequestBody RegisterUserRequest request) {
        request.setTenantId(tenantGuard.resolveTenantId(request.getTenantId()));
        if (request.getBranchId() != null) {
            tenantGuard.verifyBranchAccess(request.getBranchId());
        }
        UserDto created = authService.register(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/entitlements")
    @Operation(summary = "Get active subscription plan and enabled features for caller's hospital")
    public ResponseEntity<SuperAdminDtos.EntitlementsDto> getMyEntitlements(Authentication authentication) {
        Long userId = Long.parseLong(authentication.getName());
        User user = userRepository.findByIdAndDeletedAtIsNull(userId)
                .orElseThrow(() -> new IllegalArgumentException("Authenticated user not found"));
        return ResponseEntity.ok(subscriptionService.getEntitlements(user.getTenantId()));
    }

    @GetMapping("/internal/entitlements/{tenantId}")
    @Operation(summary = "Internal gateway lookup for hospital feature entitlements")
    public ResponseEntity<SuperAdminDtos.EntitlementsDto> getInternalEntitlements(@PathVariable Long tenantId) {
        return ResponseEntity.ok(subscriptionService.getEntitlements(tenantId));
    }

    @PostMapping("/mfa/setup")
    @Operation(summary = "Generate TOTP secret and otpauth URI for the authenticated user")
    public ResponseEntity<MfaSetupResponse> setupMfa(Authentication authentication) {
        Long userId = Long.parseLong(authentication.getName());
        return ResponseEntity.ok(mfaService.setupMfa(userId));
    }

    @PostMapping("/mfa/verify")
    @Operation(summary = "Verify TOTP code and enable MFA for the authenticated user")
    public ResponseEntity<Map<String, Object>> verifyMfa(
            Authentication authentication,
            @Valid @RequestBody MfaVerifyRequest request) {
        Long userId = Long.parseLong(authentication.getName());
        mfaService.verifyAndEnableMfa(userId, request.getCode());
        return ResponseEntity.ok(Map.of("mfaEnabled", true, "message", "MFA enabled successfully"));
    }

    private String extractClientIp(HttpServletRequest request) {
        String forwardedFor = request.getHeader("X-Forwarded-For");
        if (forwardedFor != null && !forwardedFor.isBlank()) {
            return forwardedFor.split(",")[0].trim();
        }
        return request.getRemoteAddr();
    }
}
