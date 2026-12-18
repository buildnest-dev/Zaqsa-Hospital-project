package com.zaqsa.hospital.shared.security;

import com.zaqsa.hospital.auth.entity.Branch;
import com.zaqsa.hospital.auth.repository.BranchRepository;
import jakarta.persistence.EntityNotFoundException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Enforces tenant ownership checks against the verified JWT {@link TenantContext}.
 * Only {@code SUPER_ADMIN} locked to tenant {@code 1} may act across tenants.
 */
@Component
public class TenantGuard {

    private static final long PLATFORM_TENANT_ID = 1L;

    private final BranchRepository branchRepository;

    public TenantGuard(BranchRepository branchRepository) {
        this.branchRepository = branchRepository;
    }

    public boolean isSuperAdmin() {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || !Long.valueOf(PLATFORM_TENANT_ID).equals(ctx.tenantId())) {
            return false;
        }
        List<String> roles = ctx.roles();
        if (roles == null) {
            return false;
        }
        return roles.stream().anyMatch(r ->
                "SUPER_ADMIN".equalsIgnoreCase(r) || "ROLE_SUPER_ADMIN".equalsIgnoreCase(r));
    }

    public Long currentTenantId() {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || ctx.tenantId() == null) {
            throw new AccessDeniedException("Missing authenticated tenant context");
        }
        return ctx.tenantId();
    }

    /**
     * Resolves the effective tenantId: defaults to the JWT tenantId when omitted,
     * and rejects any cross-tenant value unless the caller is {@code SUPER_ADMIN}.
     */
    public Long resolveTenantId(Long requestedTenantId) {
        Long jwtTenantId = currentTenantId();
        if (requestedTenantId == null) {
            return jwtTenantId;
        }
        if (!isSuperAdmin() && !requestedTenantId.equals(jwtTenantId)) {
            throw new AccessDeniedException("Cross-tenant access denied");
        }
        return requestedTenantId;
    }

    /**
     * Verifies that a resource's owning tenant matches the authenticated JWT tenant
     * (unless the caller is {@code SUPER_ADMIN}).
     */
    public void assertSameTenant(Long resourceTenantId) {
        Long jwtTenantId = currentTenantId();
        if (resourceTenantId == null || (!isSuperAdmin() && !resourceTenantId.equals(jwtTenantId))) {
            throw new AccessDeniedException("Cross-tenant access denied");
        }
    }

    /**
     * Verifies that {@code branchId} belongs to the authenticated JWT tenant
     * (unless the caller is {@code SUPER_ADMIN}).
     */
    public Branch verifyBranchAccess(Long branchId) {
        if (branchId == null) {
            throw new AccessDeniedException("Branch ID is required");
        }
        Branch branch = branchRepository.findById(branchId)
                .orElseThrow(() -> new EntityNotFoundException("Branch not found: " + branchId));
        assertSameTenant(branch.getTenantId());
        return branch;
    }
}
