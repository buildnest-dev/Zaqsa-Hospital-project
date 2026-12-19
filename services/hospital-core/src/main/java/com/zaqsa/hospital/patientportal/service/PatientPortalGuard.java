package com.zaqsa.hospital.patientportal.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.shared.security.TenantContext;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/**
 * Verifies that the caller holds a PATIENT JWT and that the JWT's tenantId
 * strictly matches the tenant resolved from the request's hospital slug.
 */
@Component
@RequiredArgsConstructor
public class PatientPortalGuard {

    public static final String HEADER_HOSPITAL_SLUG = "X-Hospital-Slug";

    private final TenantRepository tenantRepository;
    private final PatientRepository patientRepository;

    public record PatientSession(Tenant tenant, Patient patient) {
    }

    public PatientSession requireSession(HttpServletRequest req, String pathSlug) {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || ctx.tenantId() == null || ctx.userId() == null || ctx.userId().isBlank()) {
            throw new AccessDeniedException("Missing authenticated patient context");
        }
        List<String> roles = ctx.roles();
        if (roles == null || roles.size() != 1 || !"PATIENT".equalsIgnoreCase(roles.get(0))) {
            throw new AccessDeniedException("Patient portal requires a PATIENT token");
        }

        String rawSlug = pathSlug != null && !pathSlug.isBlank()
                ? pathSlug
                : (req != null ? req.getHeader(HEADER_HOSPITAL_SLUG) : null);
        if (rawSlug == null || rawSlug.isBlank()) {
            throw new AccessDeniedException("Hospital slug header is required");
        }

        Tenant tenant = tenantRepository.findBySlugIgnoreCaseAndDeletedAtIsNull(rawSlug.trim())
                .orElseThrow(() -> new AccessDeniedException("Hospital mismatch"));
        if (!tenant.getId().equals(ctx.tenantId())) {
            throw new AccessDeniedException("Token is not valid for this hospital");
        }
        if ("SUSPENDED".equalsIgnoreCase(String.valueOf(tenant.getStatus()))
                || "TERMINATED".equalsIgnoreCase(String.valueOf(tenant.getStatus()))) {
            throw new AccessDeniedException("Hospital portal is unavailable");
        }

        UUID patientId;
        try {
            patientId = UUID.fromString(ctx.userId().trim());
        } catch (IllegalArgumentException ex) {
            throw new AccessDeniedException("Invalid patient identity");
        }

        Patient patient = patientRepository
                .findByIdAndTenantId(patientId, String.valueOf(tenant.getId()))
                .filter(p -> p.getStatus() != Patient.PatientStatus.MERGED)
                .orElseThrow(() -> new AccessDeniedException("Patient record unavailable"));

        return new PatientSession(tenant, patient);
    }
}
