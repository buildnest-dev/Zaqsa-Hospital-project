package com.zaqsa.hospital.auth.service;

import java.util.List;
import java.util.Set;

public final class FeatureCatalog {

    private FeatureCatalog() {}

    public record FeatureDef(
            String key,
            String name,
            String category,
            String description,
            Set<String> includedInPlans
    ) {}

    public record RoleTemplate(
            String slug,
            String displayName,
            String who,
            String responsibilities,
            boolean platformOnly
    ) {}

    public static final List<FeatureDef> FEATURES = List.of(
            new FeatureDef("PATIENTS", "Patient Registry & MPI", "Core", "Registration, UHID generation, documents, consents & patient merge", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("APPOINTMENTS", "Appointments & OPD Queue", "Core", "Doctor slots, booking, token generation and outpatient queue", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("PUBLIC_PORTAL", "Public Hospital Website", "Growth", "Public doctor directory, department showcase & online self-booking", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("EMR", "Electronic Medical Records", "Clinical", "Encounters, vitals charting, diagnoses and digitally signed SOAP notes", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("EMERGENCY", "Emergency & Rapid Triage", "Clinical", "Emergency intake, triage tags and temporary unidentified workflows", Set.of("PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("IPD", "Inpatient Department (IPD)", "Clinical", "Wards, live bed board, admissions and transfers", Set.of("PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("OT", "Operation Theatre (OT)", "Clinical", "Surgery scheduling, OT readiness checklists and theatre records", Set.of("ENTERPRISE")),
            new FeatureDef("ICU", "Intensive Care Unit (ICU)", "Clinical", "Critical-care monitoring, ventilator beds and intensive charting", Set.of("ENTERPRISE")),
            new FeatureDef("LAB", "Laboratory Information System", "Diagnostics", "Specimen barcode tracking, worklist and verified lab results", Set.of("PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("RADIOLOGY", "Radiology Information System", "Diagnostics", "Imaging study orders, modalities and signed radiology reports", Set.of("PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("PHARMACY", "Pharmacy & Dispensing", "Support & ERP", "Drug catalog, outpatient/IPD dispensing queue and stock billing", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("BILLING", "Billing & Insurance Claims", "Finance", "Encounter charges, invoices, payments and insurance claims", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("INSURANCE", "Insurance & Ayushman Coverage", "Finance", "Patient Ayushman / health insurance coverage, manual verification & claims tracking", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("INVENTORY", "Inventory, CSSD & Blood Bank", "Support & ERP", "Procurement, store stock, sterilization cycles, dietary & blood bank", Set.of("ENTERPRISE")),
            new FeatureDef("HR_ATTENDANCE", "HR, Biometric Attendance & Payroll", "Workforce", "Staff directory, fingerprint attendance kiosk and monthly payroll", Set.of("PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("REPORTS", "Analytics & Exports", "Analytics", "Occupancy, revenue, OPD analytics with PDF and Excel exports", Set.of("STARTER", "PROFESSIONAL", "ENTERPRISE")),
            new FeatureDef("AI_TOOLS", "Clinical AI Copilot", "Add-on", "AI drug interaction alerts and clinical drafting assistance", Set.of("ENTERPRISE")),
            new FeatureDef("MFA_ENFORCEMENT", "Two-Factor Security (MFA)", "Security", "TOTP authenticator security for hospital staff accounts", Set.of("PROFESSIONAL", "ENTERPRISE"))
    );

    public static final List<RoleTemplate> ROLES = List.of(
            new RoleTemplate("SUPER_ADMIN", "ZAQSA Super Admin", "ZAQSA team", "Tenants, subscriptions, configurations", true),
            new RoleTemplate("OWNER", "Hospital Owner", "Owners, directors", "Revenue, expenses, performance, alerts", false),
            new RoleTemplate("MEDICAL_DIRECTOR", "Medical Superintendent", "Medical leadership", "Clinical quality and safety", false),
            new RoleTemplate("HOSPITAL_ADMIN", "Hospital Admin", "Administrators", "Entire hospital operations", false),
            new RoleTemplate("RECEPTIONIST", "Reception", "Front desk", "Registration, appointments, tokens", false),
            new RoleTemplate("DOCTOR", "Doctor", "Physicians and consultants", "Consultation, orders, records", false),
            new RoleTemplate("NURSE", "Nurse", "Nursing staff", "Ward care, medicines, monitoring", false),
            new RoleTemplate("EMERGENCY", "Emergency", "Emergency staff", "Triage and rapid clinical documentation", false),
            new RoleTemplate("OT_COORDINATOR", "OT", "Surgeons and OT staff", "Scheduling, readiness and records", false),
            new RoleTemplate("ICU_STAFF", "ICU", "Critical-care staff", "Monitoring and critical-care documentation", false),
            new RoleTemplate("PHARMACIST", "Pharmacy", "Pharmacists", "Dispensing, inventory and billing", false),
            new RoleTemplate("LAB_TECH", "Laboratory", "Technicians and pathologists", "Samples and results", false),
            new RoleTemplate("RADIOLOGIST", "Radiology", "Radiologists and technicians", "Imaging and reporting", false),
            new RoleTemplate("AMBULANCE_DRIVER", "Ambulance Driver", "Ambulance fleet drivers", "Accept emergency requests and share live GPS location", false)
    );

    public static Set<String> defaultFeaturesForPlan(String planCode) {
        String plan = planCode == null ? "STARTER" : planCode.trim().toUpperCase();
        if ("CUSTOM".equals(plan)) {
            plan = "ENTERPRISE";
        }
        String finalPlan = plan;
        return FEATURES.stream()
                .filter(f -> f.includedInPlans().contains(finalPlan))
                .map(FeatureDef::key)
                .collect(java.util.stream.Collectors.toSet());
    }
}
