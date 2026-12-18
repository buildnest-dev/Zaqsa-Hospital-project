package com.zaqsa.hospital.auth.controller;

import com.zaqsa.hospital.auth.dto.*;
import com.zaqsa.hospital.auth.service.*;
import com.zaqsa.hospital.shared.security.TenantGuard;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.Set;

/**
 * User administration — list, update, assign roles, deactivate.
 * Registration (POST /register) is on AuthController and open to any authenticated ADMIN caller.
 */
@RestController
@RequestMapping("/auth/admin/users")
@RequiredArgsConstructor
@Tag(name = "User Administration", description = "Manage hospital users, roles, and status")
public class AdminUserController {

    private final OrgService orgService;
    private final AuthService authService;
    private final TenantGuard tenantGuard;

    @GetMapping
    @Operation(summary = "Paginated list of users for a tenant")
    public ResponseEntity<Page<UserDto>> listUsers(
            @RequestParam(required = false) Long tenantId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(defaultValue = "fullName") String sort) {
        Page<UserDto> result = orgService
                .listUsers(tenantGuard.resolveTenantId(tenantId), PageRequest.of(page, size, Sort.by(sort)))
                .map(authService::toUserDto);
        return ResponseEntity.ok(result);
    }

    @GetMapping("/{id}")
    @Operation(summary = "Get a single user")
    public ResponseEntity<UserDto> getUser(
            @PathVariable Long id,
            @RequestParam(required = false) Long tenantId) {
        return ResponseEntity.ok(authService.toUserDto(orgService.getUser(id, tenantGuard.resolveTenantId(tenantId))));
    }

    @PostMapping
    @Operation(summary = "Create a new user (alias for /register with admin context)")
    public ResponseEntity<UserDto> createUser(@Valid @RequestBody RegisterUserRequest req) {
        req.setTenantId(tenantGuard.resolveTenantId(req.getTenantId()));
        if (req.getBranchId() != null) {
            tenantGuard.verifyBranchAccess(req.getBranchId());
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(authService.register(req));
    }

    @PutMapping("/{id}")
    @Operation(summary = "Update user profile fields (fullName, email, phone, branchId, status…)")
    public ResponseEntity<UserDto> updateUser(
            @PathVariable Long id,
            @RequestParam(required = false) Long tenantId,
            @RequestBody UpdateUserRequest req) {
        Long resolvedTenantId = tenantGuard.resolveTenantId(tenantId);
        if (req.getBranchId() != null) {
            tenantGuard.verifyBranchAccess(req.getBranchId());
        }
        return ResponseEntity.ok(orgService.updateUser(id, resolvedTenantId, req, authService));
    }

    @PutMapping("/{id}/roles")
    @Operation(summary = "Replace a user's role set")
    public ResponseEntity<UserDto> assignRoles(
            @PathVariable Long id,
            @RequestParam(required = false) Long tenantId,
            @RequestBody Map<String, Set<String>> body) {
        Set<String> roleSlugs = body.get("roleSlugs");
        if (roleSlugs == null || roleSlugs.isEmpty()) {
            throw new IllegalArgumentException("roleSlugs must be a non-empty set of role slug strings");
        }
        return ResponseEntity.ok(orgService.assignRoles(id, tenantGuard.resolveTenantId(tenantId), roleSlugs, authService));
    }

    @DeleteMapping("/{id}")
    @Operation(summary = "Soft-delete (deactivate) a user")
    public ResponseEntity<Map<String, String>> deleteUser(
            @PathVariable Long id,
            @RequestParam(required = false) Long tenantId) {
        orgService.softDeleteUser(id, tenantGuard.resolveTenantId(tenantId));
        return ResponseEntity.ok(Map.of("message", "User deactivated successfully"));
    }
}
