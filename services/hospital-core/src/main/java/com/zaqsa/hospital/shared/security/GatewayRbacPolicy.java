package com.zaqsa.hospital.shared.security;

import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Direct Java port of {@code services/api-gateway/rbac.js} and {@code FEATURE_PREFIX_MAP}.
 * Evaluates declarative RBAC rules top-to-bottom (first match wins) and checks tenant
 * subscription feature flags before reaching controller handlers.
 */
@Component
public class GatewayRbacPolicy {

    private static final List<String> ADMIN = List.of("HOSPITAL_ADMIN");
    private static final List<String> CLINICAL_LEAD = List.of(
            "DOCTOR",
            "ATTENDING_PHYSICIAN",
            "SENIOR_CLINICIAN",
            "RESIDENT",
            "SURGEON",
            "MEDICAL_DIRECTOR",
            "MEDICAL_SUPERINTENDENT"
    );

    private record FeaturePrefix(String prefix, String featureKey) {
    }

    private record RbacRule(
            String prefix,
            Pattern pattern,
            Set<String> methods,
            Set<String> roles
    ) {
        boolean matches(String path, String method) {
            if (!path.startsWith(prefix)) {
                return false;
            }
            if (pattern != null && !pattern.matcher(path).matches()) {
                return false;
            }
            return methods == null || methods.isEmpty() || methods.contains(method);
        }
    }

    private static final List<FeaturePrefix> FEATURE_PREFIX_MAP = List.of(
            new FeaturePrefix("/ipd/surgeries", "OT"),
            new FeaturePrefix("/patients", "PATIENTS"),
            new FeaturePrefix("/appointments", "APPOINTMENTS"),
            new FeaturePrefix("/slots", "APPOINTMENTS"),
            new FeaturePrefix("/queue", "APPOINTMENTS"),
            new FeaturePrefix("/emr", "EMR"),
            new FeaturePrefix("/ipd", "IPD"),
            new FeaturePrefix("/lab", "LAB"),
            new FeaturePrefix("/radiology", "RADIOLOGY"),
            new FeaturePrefix("/pharmacy", "PHARMACY"),
            new FeaturePrefix("/billing", "BILLING"),
            new FeaturePrefix("/insurance", "INSURANCE"),
            new FeaturePrefix("/patient/insurance", "INSURANCE"),
            new FeaturePrefix("/inventory", "INVENTORY"),
            new FeaturePrefix("/hr", "HR_ATTENDANCE"),
            new FeaturePrefix("/reports", "REPORTS"),
            new FeaturePrefix("/ai", "AI_TOOLS")
    );

    private final List<RbacRule> rules;

    public GatewayRbacPolicy() {
        List<RbacRule> r = new ArrayList<>();

        // Internal service-only endpoints blocked externally
        r.add(rule("/auth/internal", null, null, Collections.emptyList()));

        // ZAQSA Super Admin platform control
        r.add(rule("/auth/superadmin", null, null, List.of("SUPER_ADMIN")));

        // Auth self-service
        r.add(rule("/auth/entitlements", null, null, List.of("*")));
        r.add(rule("/auth/logout", null, null, List.of("*")));
        r.add(rule("/auth/mfa", null, null, List.of("*")));
        r.add(rule("/auth/register", null, null, union(ADMIN, "SUPER_ADMIN", "HR", "HR_ADMIN")));

        // Module 01 & 02: Organisation & Access Management
        r.add(rule("/auth/admin/users", null, null, union(ADMIN, "SUPER_ADMIN", "HR", "HR_ADMIN")));
        r.add(rule("/auth/admin/roles", null, null, union(ADMIN, "SUPER_ADMIN")));
        r.add(rule("/auth/admin/branches", null, Set.of("GET"), List.of("*")));
        r.add(rule("/auth/admin/branches", null, null, union(ADMIN, "SUPER_ADMIN")));
        r.add(rule("/auth/admin/departments", null, Set.of("GET"), List.of("*")));
        r.add(rule("/auth/admin/departments", null, null, union(ADMIN, "SUPER_ADMIN", "DEPARTMENT_HEAD", "MEDICAL_DIRECTOR")));
        r.add(rule("/auth/admin", null, null, union(ADMIN, "SUPER_ADMIN")));

        // Module 20: HR & Payroll
        r.add(rule("/hr/attendance/enroll", null, Set.of("POST"), union(ADMIN, "HR", "HR_ADMIN", "DEPARTMENT_HEAD")));
        r.add(rule("/hr/attendance/templates", null, Set.of("DELETE"), union(ADMIN, "HR", "HR_ADMIN", "DEPARTMENT_HEAD")));
        r.add(rule("/hr/attendance", null, null, List.of("*")));
        r.add(rule("/hr/payroll/staff", null, Set.of("GET"), List.of("*")));
        r.add(rule("/hr/payroll", null, null, union(ADMIN, "OWNER", "HR", "HR_ADMIN", "FINANCE_ADMIN", "PAYROLL_ADMIN")));
        r.add(rule("/hr", null, null, union(ADMIN, "OWNER", "HR", "HR_ADMIN", "DEPARTMENT_HEAD")));

        // Public Portal (unauthenticated anonymous visitors + defense-in-depth)
        r.add(rule("/public/h", Pattern.compile("^/public/h/[^/]+/tests/.*$"), Set.of("GET", "POST"), List.of("*")));
        r.add(rule("/public/h", Pattern.compile("^/public/h/[^/]+/ambulance/.*$"), Set.of("GET", "POST"), List.of("*")));
        r.add(rule("/public/ambulance", null, Set.of("GET", "POST"), List.of("*")));

        // Emergency Ambulance Dispatch & Driver Console
        r.add(rule("/ambulance/fleet", null, Set.of("GET"), union(ADMIN, "AMBULANCE_DRIVER", "EMERGENCY", "RECEPTIONIST")));
        r.add(rule("/ambulance/fleet", null, Set.of("POST", "PATCH"), union(ADMIN, "EMERGENCY")));
        r.add(rule("/ambulance/driver", null, Set.of("GET"), union(ADMIN, "AMBULANCE_DRIVER", "EMERGENCY", "RECEPTIONIST")));
        r.add(rule("/ambulance/driver", null, Set.of("POST"), union(ADMIN, "AMBULANCE_DRIVER", "EMERGENCY")));

        // Read-only Patient Portal & Test Booking endpoints (isolated from staff roles)
        r.add(rule("/patient/profile", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/queue", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/appointments", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/reports", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/prescriptions", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/visits", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/bills", null, Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/insurance", Pattern.compile("^/patient/insurance$"), Set.of("GET", "POST"), List.of("PATIENT")));
        r.add(rule("/patient/h", Pattern.compile("^/patient/h/[^/]+/insurance$"), Set.of("GET", "POST"), List.of("PATIENT")));
        r.add(rule("/patient/tests", Pattern.compile("^/patient/tests(/h/[^/]+)?/catalog$"), Set.of("GET"), List.of("PATIENT")));
        r.add(rule("/patient/tests", Pattern.compile("^/patient/tests(/h/[^/]+)?/bookings(/\\d+/cancel)?$"), Set.of("GET", "POST"), List.of("PATIENT")));

        // Staff Test Appointments & Checkups
        r.add(rule("/test-bookings", Pattern.compile("^/test-bookings(/catalog)?$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "LAB_TECH", "PATHOLOGIST", "RADIOLOGIST", "RADIOLOGY_TECH"))));
        r.add(rule("/test-bookings", Pattern.compile("^/test-bookings$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/test-bookings", Pattern.compile("^/test-bookings/\\d+/link-patient$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/test-bookings", Pattern.compile("^/test-bookings/\\d+/(check-in|start|complete|cancel)$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST", "LAB_TECH", "PATHOLOGIST", "RADIOLOGIST", "RADIOLOGY_TECH")));

        // Module 06 & 09: EMR
        r.add(rule("/emr/notes", null, Set.of("POST", "PUT", "PATCH"), unionAll(ADMIN, CLINICAL_LEAD, List.of("EMERGENCY", "ICU_STAFF", "EMR_AMENDER"))));
        r.add(rule("/emr/medication-orders", null, Set.of("POST", "PUT", "PATCH"), unionAll(ADMIN, CLINICAL_LEAD, List.of("ICU_STAFF"))));
        r.add(rule("/emr/medication-administrations", null, Set.of("POST", "PUT", "PATCH"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE", "ICU_STAFF", "EMERGENCY"))));
        r.add(rule("/emr/vitals", null, Set.of("POST", "PUT"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE", "EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/emr/diagnoses", null, Set.of("POST", "PUT"), unionAll(ADMIN, CLINICAL_LEAD, List.of("EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/emr/encounters", null, Set.of("POST", "PUT", "PATCH"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR", "RECEPTIONIST"))));
        r.add(rule("/emr", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR", "PHARMACIST"))));

        // Module 05 & 18: Patient Registry
        r.add(rule("/patients", null, Set.of("POST", "PUT", "PATCH", "DELETE"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));
        r.add(rule("/patients", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("OWNER", "RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR", "PHARMACIST", "LAB_TECH", "RADIOLOGIST", "BILLING", "CLAIMS"))));

        // Module 05: Appointments, Slots & OPD Token Queue
        r.add(rule("/queue/public", null, null, Collections.emptyList()));
        r.add(rule("/queue/demo/reset", null, Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE"))));
        r.add(rule("/queue/timings", null, Set.of("PUT", "POST", "DELETE"), unionAll(ADMIN, CLINICAL_LEAD, List.of("SUPER_ADMIN"))));
        r.add(rule("/queue/timings", null, Set.of("GET"), List.of("*")));
        r.add(rule("/queue/tokens", Pattern.compile("^/queue/tokens/\\d+/(call|complete|skip|recall)$"), Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE"))));
        r.add(rule("/queue/doctors", Pattern.compile("^/queue/doctors/\\d+/(complete-and-call-next|session)$"), Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("NURSE"))));
        r.add(rule("/queue/tokens", Pattern.compile("^/queue/tokens/\\d+/cancel$"), Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE"))));
        r.add(rule("/queue/tokens", null, Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE"))));
        r.add(rule("/queue", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("OWNER", "RECEPTIONIST", "NURSE", "EMERGENCY"))));
        r.add(rule("/slots", null, Set.of("POST", "DELETE", "PUT"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST"))));
        r.add(rule("/slots", null, Set.of("GET"), List.of("*")));
        r.add(rule("/appointments", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY"))));

        // Module 08, 10, 14: IPD, ICU & OT
        r.add(rule("/ipd/surgeries", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("SURGEON", "OT_COORDINATOR", "OT_STAFF", "ANESTHETIST", "NURSE"))));
        r.add(rule("/ipd", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("ADMISSION_CLERK", "NURSE", "ICU_STAFF", "EMERGENCY", "OT_COORDINATOR"))));

        // Module 16b: Insurance & Ayushman Card Coverage (MVP)
        r.add(rule("/insurance/patients", Pattern.compile("^/insurance/patients/[^/]+/coverages$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));
        r.add(rule("/insurance/patients", Pattern.compile("^/insurance/patients/[^/]+/coverages$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/patients", Pattern.compile("^/insurance/patients/[^/]+/claims$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));
        r.add(rule("/insurance/coverages", Pattern.compile("^/insurance/coverages/\\d+$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));
        r.add(rule("/insurance/coverages", Pattern.compile("^/insurance/coverages/\\d+$"), Set.of("PUT"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/coverages", Pattern.compile("^/insurance/coverages/\\d+/(verify|reveal)$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/coverages", Pattern.compile("^/insurance/coverages/\\d+/logs$"), Set.of("GET"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/claims", Pattern.compile("^/insurance/claims(/[^/]+)?$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));
        r.add(rule("/insurance/claims", Pattern.compile("^/insurance/claims$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/claims", Pattern.compile("^/insurance/claims/[^/]+/transition$"), Set.of("POST"),
                union(ADMIN, "RECEPTIONIST")));
        r.add(rule("/insurance/claims", Pattern.compile("^/insurance/claims/[^/]+/(settle|reject)$"), Set.of("POST"),
                ADMIN));
        r.add(rule("/insurance/invoices", Pattern.compile("^/insurance/invoices/[^/]+/split$"), Set.of("GET"),
                unionAll(ADMIN, CLINICAL_LEAD, List.of("RECEPTIONIST", "NURSE", "EMERGENCY", "ICU_STAFF", "OT_COORDINATOR"))));

        // Module 15 & 16: Billing & Claims
        r.add(rule("/billing/claims", Pattern.compile("^/billing/claims/[^/]+/reconcile$"), Set.of("PUT"), ADMIN));
        r.add(rule("/billing/payments", null, Set.of("POST"), union(ADMIN, "BILLING", "CASHIER", "FINANCE", "FINANCE_ADMIN", "PHARMACIST")));
        r.add(rule("/billing/invoices", null, Set.of("GET"), union(ADMIN, "OWNER", "BILLING", "CASHIER", "FINANCE", "FINANCE_ADMIN", "PHARMACIST", "CLAIMS")));
        r.add(rule("/billing", null, null, union(ADMIN, "OWNER", "BILLING", "CASHIER", "FINANCE", "FINANCE_ADMIN", "PHARMACIST", "CLAIMS")));

        // Module 13: Pharmacy
        r.add(rule("/pharmacy/drugs", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("PHARMACIST", "NURSE", "ICU_STAFF"))));
        r.add(rule("/pharmacy", null, null, union(ADMIN, "PHARMACIST")));

        // Module 11: Laboratory LIMS
        r.add(rule("/lab/orders", null, Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("LAB_TECH", "PATHOLOGIST", "NURSE", "EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/lab", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("LAB_TECH", "PATHOLOGIST", "NURSE", "EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/lab", null, null, union(ADMIN, "LAB_TECH", "PATHOLOGIST")));

        // Module 12: Radiology RIS
        r.add(rule("/radiology/orders", null, Set.of("POST"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RADIOLOGIST", "RADIOLOGY_TECH", "EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/radiology", null, Set.of("GET"), unionAll(ADMIN, CLINICAL_LEAD, List.of("RADIOLOGIST", "RADIOLOGY_TECH", "NURSE", "EMERGENCY", "ICU_STAFF"))));
        r.add(rule("/radiology", null, null, union(ADMIN, "RADIOLOGIST", "RADIOLOGY_TECH")));

        // Module 19, 21, 22, 23, 24, 26: Inventory & Support Services
        r.add(rule("/inventory/housekeeping", null, null, union(ADMIN, "HOUSEKEEPING", "NURSE", "STOREKEEPER")));
        r.add(rule("/inventory/dietary", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("DIETITIAN", "KITCHEN", "NURSE"))));
        r.add(rule("/inventory/blood-bank", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("BLOOD_BANK", "ICU_STAFF", "EMERGENCY"))));
        r.add(rule("/inventory", null, null, union(ADMIN, "STOREKEEPER", "PURCHASING", "CSSD", "BIOMEDICAL", "PHARMACIST")));

        // Module 31 & 32: AI & Reports
        r.add(rule("/ai", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("PHARMACIST"))));
        r.add(rule("/reports", null, null, unionAll(ADMIN, CLINICAL_LEAD, List.of("OWNER", "EXECUTIVE", "FINANCE", "FINANCE_ADMIN", "BILLING", "HR", "HR_ADMIN"))));

        // Notifications
        r.add(rule("/notifications", null, null, union(ADMIN, "SYSTEM")));

        // Health, error dispatch, metrics, actuator, and API docs (explicit rules before default-deny)
        r.add(rule("/health", null, Set.of("GET"), List.of("*")));
        r.add(rule("/actuator/health", null, Set.of("GET"), List.of("*")));
        r.add(rule("/actuator", null, null, List.of("SUPER_ADMIN")));
        r.add(rule("/metrics", null, Set.of("GET"), union(ADMIN, "SUPER_ADMIN")));
        r.add(rule("/error", null, null, List.of("*")));
        r.add(rule("/swagger-ui", null, null, List.of("SUPER_ADMIN")));
        r.add(rule("/v3/api-docs", null, null, List.of("SUPER_ADMIN")));
        r.add(rule("/api-docs", null, null, List.of("SUPER_ADMIN")));

        this.rules = List.copyOf(r);
    }

    public boolean isAuthorized(String path, String method, List<String> userRoles) {
        if (userRoles == null || userRoles.isEmpty()) {
            return false;
        }
        boolean isPatient = userRoles.stream().anyMatch(r -> "PATIENT".equalsIgnoreCase(r));
        if (isPatient && !path.startsWith("/patient/")) {
            return false;
        }
        String normalizedMethod = method.toUpperCase();
        for (RbacRule rule : rules) {
            if (!rule.matches(path, normalizedMethod)) {
                continue;
            }
            if (rule.roles().contains("*")) {
                return true;
            }
            return userRoles.stream().anyMatch(role -> rule.roles().contains(role.toUpperCase()));
        }
        return false;
    }

    public Optional<String> resolveRequiredFeature(String path) {
        if (path != null && path.matches("^/patient/h/[^/]+/insurance$")) {
            return Optional.of("INSURANCE");
        }
        return FEATURE_PREFIX_MAP.stream()
                .filter(fp -> path.startsWith(fp.prefix()))
                .map(FeaturePrefix::featureKey)
                .findFirst();
    }

    public Map<String, Object> forbiddenBody(String method, String path, List<String> userRoles) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", "Forbidden");
        body.put("detail", "Role(s) [" + String.join(", ", userRoles) + "] not authorized for " + method + " " + path);
        return body;
    }

    private static RbacRule rule(String prefix, Pattern pattern, Set<String> methods, Collection<String> roles) {
        return new RbacRule(prefix, pattern, methods, Set.copyOf(roles));
    }

    private static List<String> union(Collection<String> base, String... extra) {
        List<String> out = new ArrayList<>(base);
        Collections.addAll(out, extra);
        return out;
    }

    @SafeVarargs
    private static List<String> unionAll(Collection<String>... parts) {
        List<String> out = new ArrayList<>();
        for (Collection<String> p : parts) {
            out.addAll(p);
        }
        return out;
    }
}
