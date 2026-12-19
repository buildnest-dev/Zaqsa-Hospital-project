package com.zaqsa.hospital.shared.security;

import com.zaqsa.hospital.auth.entity.Branch;
import com.zaqsa.hospital.auth.repository.BranchRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TenantGuardAndRbacTest {

    @Mock
    private BranchRepository branchRepository;

    @InjectMocks
    private TenantGuard tenantGuard;

    private final GatewayRbacPolicy rbacPolicy = new GatewayRbacPolicy();

    @AfterEach
    void clearContext() {
        TenantContext.clear();
    }

    private void setTenant(Long tenantId, Long branchId, List<String> roles) {
        TenantContext.set(new TenantContext(
                "100",
                tenantId,
                branchId,
                roles,
                roles.isEmpty() ? "" : roles.get(0),
                "Asia/Kolkata",
                60,
                false,
                false
        ));
    }

    private Branch branch(Long id, Long tenantId) {
        Branch b = new Branch();
        b.setId(id);
        b.setTenantId(tenantId);
        b.setName("Branch " + id);
        return b;
    }

    @Test
    void aarogyaAdminBlockedFromTenant1AndAllowedOwnTenant() {
        setTenant(30002L, 30002L, List.of("HOSPITAL_ADMIN"));
        assertEquals(30002L, tenantGuard.resolveTenantId(null));
        assertEquals(30002L, tenantGuard.resolveTenantId(30002L));
        assertThrows(AccessDeniedException.class, () -> tenantGuard.resolveTenantId(1L));

        when(branchRepository.findById(1L)).thenReturn(Optional.of(branch(1L, 1L)));
        when(branchRepository.findById(30002L)).thenReturn(Optional.of(branch(30002L, 30002L)));
        assertThrows(AccessDeniedException.class, () -> tenantGuard.verifyBranchAccess(1L));
        assertEquals(30002L, tenantGuard.verifyBranchAccess(30002L).getId());
    }

    @Test
    void zaqsaAdminBlockedFromTenant30002() {
        setTenant(1L, 1L, List.of("HOSPITAL_ADMIN"));
        assertEquals(1L, tenantGuard.resolveTenantId(null));
        assertEquals(1L, tenantGuard.resolveTenantId(1L));
        assertThrows(AccessDeniedException.class, () -> tenantGuard.resolveTenantId(30002L));

        when(branchRepository.findById(30002L)).thenReturn(Optional.of(branch(30002L, 30002L)));
        assertThrows(AccessDeniedException.class, () -> tenantGuard.verifyBranchAccess(30002L));
    }

    @Test
    void superAdminOnTenant1CanActAcrossTenantsButNotOnOtherTenants() {
        setTenant(1L, 1L, List.of("SUPER_ADMIN"));
        assertTrue(tenantGuard.isSuperAdmin());
        assertEquals(30002L, tenantGuard.resolveTenantId(30002L));
        when(branchRepository.findById(30002L)).thenReturn(Optional.of(branch(30002L, 30002L)));
        assertEquals(30002L, tenantGuard.verifyBranchAccess(30002L).getId());

        // SUPER_ADMIN role on a non-1 tenant must NOT grant cross-tenant access
        setTenant(30002L, 30002L, List.of("SUPER_ADMIN"));
        assertFalse(tenantGuard.isSuperAdmin());
        assertThrows(AccessDeniedException.class, () -> tenantGuard.resolveTenantId(1L));
    }

    @Test
    void gatewayRbacPolicyIsDefaultDenyWithExplicitInfrastructureRules() {
        assertFalse(rbacPolicy.isAuthorized("/unknown/endpoint", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(rbacPolicy.isAuthorized("/emr/diagnoses/1", "DELETE", List.of("DOCTOR")));
        assertTrue(rbacPolicy.isAuthorized("/actuator/health", "GET", List.of("DOCTOR")));
        assertFalse(rbacPolicy.isAuthorized("/actuator/health", "GET", List.of("PATIENT")));
        assertFalse(rbacPolicy.isAuthorized("/actuator/env", "GET", List.of("HOSPITAL_ADMIN")));
        assertTrue(rbacPolicy.isAuthorized("/actuator/env", "GET", List.of("SUPER_ADMIN")));
        assertTrue(rbacPolicy.isAuthorized("/metrics", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(rbacPolicy.isAuthorized("/metrics", "GET", List.of("DOCTOR")));
        assertTrue(rbacPolicy.isAuthorized("/error", "GET", List.of("DOCTOR")));
        assertFalse(rbacPolicy.isAuthorized("/swagger-ui/index.html", "GET", List.of("DOCTOR")));
        assertFalse(rbacPolicy.isAuthorized("/swagger-ui/index.html", "GET", List.of("HOSPITAL_ADMIN")));
        assertTrue(rbacPolicy.isAuthorized("/swagger-ui/index.html", "GET", List.of("SUPER_ADMIN")));
        assertFalse(rbacPolicy.isAuthorized("/v3/api-docs", "GET", List.of("HOSPITAL_ADMIN")));
        assertTrue(rbacPolicy.isAuthorized("/v3/api-docs", "GET", List.of("SUPER_ADMIN")));
    }
}
