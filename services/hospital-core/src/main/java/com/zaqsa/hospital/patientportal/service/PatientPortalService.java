package com.zaqsa.hospital.patientportal.service;

import com.zaqsa.hospital.appointment.dto.QueueDtos.PublicTrackedTokenDto;
import com.zaqsa.hospital.appointment.entity.Appointment;
import com.zaqsa.hospital.appointment.entity.AppointmentStatus;
import com.zaqsa.hospital.appointment.repository.AppointmentRepository;
import com.zaqsa.hospital.appointment.service.QueueService;
import com.zaqsa.hospital.auth.entity.Department;
import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.auth.repository.DepartmentRepository;
import com.zaqsa.hospital.auth.repository.UserRepository;
import com.zaqsa.hospital.billing.entity.Invoice;
import com.zaqsa.hospital.billing.entity.InvoiceStatus;
import com.zaqsa.hospital.billing.entity.Payment;
import com.zaqsa.hospital.billing.repository.InvoiceRepository;
import com.zaqsa.hospital.billing.repository.PaymentRepository;
import com.zaqsa.hospital.emr.entity.Diagnosis;
import com.zaqsa.hospital.emr.entity.Encounter;
import com.zaqsa.hospital.emr.entity.EncounterStatus;
import com.zaqsa.hospital.emr.entity.MedStatus;
import com.zaqsa.hospital.emr.entity.MedicationOrder;
import com.zaqsa.hospital.emr.repository.DiagnosisRepository;
import com.zaqsa.hospital.emr.repository.EncounterRepository;
import com.zaqsa.hospital.emr.repository.MedicationOrderRepository;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.entity.LabResult;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.lab.repository.LabResultRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patientportal.entity.PatientAccessLog;
import com.zaqsa.hospital.patientportal.repository.PatientAccessLogRepository;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.entity.RadiologyReport;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.radiology.repository.RadiologyReportRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.ClientIpResolver;
import com.zaqsa.hospital.shared.util.PatientNumericId;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class PatientPortalService {

    private static final Set<AppointmentStatus> PAST_APPOINTMENT_STATUSES = Set.of(
            AppointmentStatus.COMPLETED,
            AppointmentStatus.CANCELLED,
            AppointmentStatus.NO_SHOW
    );

    private final QueueService queueService;
    private final AppointmentRepository appointmentRepository;
    private final LabOrderRepository labOrderRepository;
    private final LabResultRepository labResultRepository;
    private final RadiologyOrderRepository radiologyOrderRepository;
    private final RadiologyReportRepository radiologyReportRepository;
    private final MedicationOrderRepository medicationOrderRepository;
    private final EncounterRepository encounterRepository;
    private final DiagnosisRepository diagnosisRepository;
    private final InvoiceRepository invoiceRepository;
    private final PaymentRepository paymentRepository;
    private final UserRepository userRepository;
    private final DepartmentRepository departmentRepository;
    private final PatientAccessLogRepository accessLogRepository;
    private final ClientIpResolver clientIpResolver;

    public PatientPortalService(
            QueueService queueService,
            AppointmentRepository appointmentRepository,
            LabOrderRepository labOrderRepository,
            LabResultRepository labResultRepository,
            RadiologyOrderRepository radiologyOrderRepository,
            RadiologyReportRepository radiologyReportRepository,
            MedicationOrderRepository medicationOrderRepository,
            EncounterRepository encounterRepository,
            DiagnosisRepository diagnosisRepository,
            InvoiceRepository invoiceRepository,
            PaymentRepository paymentRepository,
            UserRepository userRepository,
            DepartmentRepository departmentRepository,
            PatientAccessLogRepository accessLogRepository) {
        this(queueService, appointmentRepository, labOrderRepository, labResultRepository, radiologyOrderRepository,
                radiologyReportRepository, medicationOrderRepository, encounterRepository, diagnosisRepository,
                invoiceRepository, paymentRepository, userRepository, departmentRepository, accessLogRepository,
                new ClientIpResolver(false));
    }

    @Autowired
    public PatientPortalService(
            QueueService queueService,
            AppointmentRepository appointmentRepository,
            LabOrderRepository labOrderRepository,
            LabResultRepository labResultRepository,
            RadiologyOrderRepository radiologyOrderRepository,
            RadiologyReportRepository radiologyReportRepository,
            MedicationOrderRepository medicationOrderRepository,
            EncounterRepository encounterRepository,
            DiagnosisRepository diagnosisRepository,
            InvoiceRepository invoiceRepository,
            PaymentRepository paymentRepository,
            UserRepository userRepository,
            DepartmentRepository departmentRepository,
            PatientAccessLogRepository accessLogRepository,
            ClientIpResolver clientIpResolver) {
        this.queueService = queueService;
        this.appointmentRepository = appointmentRepository;
        this.labOrderRepository = labOrderRepository;
        this.labResultRepository = labResultRepository;
        this.radiologyOrderRepository = radiologyOrderRepository;
        this.radiologyReportRepository = radiologyReportRepository;
        this.medicationOrderRepository = medicationOrderRepository;
        this.encounterRepository = encounterRepository;
        this.diagnosisRepository = diagnosisRepository;
        this.invoiceRepository = invoiceRepository;
        this.paymentRepository = paymentRepository;
        this.userRepository = userRepository;
        this.departmentRepository = departmentRepository;
        this.accessLogRepository = accessLogRepository;
        this.clientIpResolver = clientIpResolver;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getProfile(Tenant tenant, Patient patient) {
        String fullName = buildPatientFullName(patient);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("uhid", patient.getUhid());
        out.put("fullName", fullName);
        out.put("firstName", patient.getFirstName());
        out.put("lastName", patient.getLastName());
        out.put("maskedPhone", PatientAuthService.maskPhone(patient.getPhone()));
        out.put("gender", patient.getGender() != null ? patient.getGender().name() : null);
        out.put("dateOfBirth", patient.getDateOfBirth());
        out.put("bloodGroup", patient.getBloodGroup());
        out.put("hospitalName", tenant.getName());
        out.put("hospitalSlug", tenant.getSlug());
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getTodayQueue(Tenant tenant, Patient patient) {
        String tz = tenant.getTimezone() != null && !tenant.getTimezone().isBlank()
                ? tenant.getTimezone()
                : "Asia/Kolkata";
        List<PublicTrackedTokenDto> tokens = queueService.trackPublicTokens(patient.getUhid(), tz);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("timezone", tz);
        out.put("tokens", tokens);
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getAppointments(Tenant tenant, Patient patient) {
        long numericPid = toNumericPatientId(patient.getId(), patient.getUhid());
        String tz = tenant.getTimezone() != null && !tenant.getTimezone().isBlank()
                ? tenant.getTimezone()
                : "Asia/Kolkata";
        LocalDate today = LocalDate.now(ZoneId.of(tz));

        List<Appointment> all = appointmentRepository
                .findByTenantIdAndPatientIdOrderByAppointmentDateDesc(String.valueOf(tenant.getId()), numericPid);

        List<Map<String, Object>> upcoming = new ArrayList<>();
        List<Map<String, Object>> past = new ArrayList<>();

        for (Appointment a : all) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", a.getId());
            item.put("appointmentNumber", a.getAppointmentNumber());
            item.put("appointmentDate", a.getAppointmentDate());
            item.put("startTime", a.getSlot() != null ? a.getSlot().getStartTime() : null);
            item.put("endTime", a.getSlot() != null ? a.getSlot().getEndTime() : null);
            item.put("doctorName", a.getDoctorName());
            item.put("departmentName", a.getDepartmentName());
            item.put("appointmentType", a.getAppointmentType() != null ? a.getAppointmentType().name() : null);
            item.put("status", a.getStatus() != null ? a.getStatus().name() : null);
            item.put("tokenNumber", a.getTokenNumber());

            boolean isPast = a.getAppointmentDate() == null
                    || a.getAppointmentDate().isBefore(today)
                    || PAST_APPOINTMENT_STATUSES.contains(a.getStatus());
            if (isPast) {
                past.add(item);
            } else {
                upcoming.add(item);
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("upcoming", upcoming);
        out.put("past", past);
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getReports(Tenant tenant, Patient patient) {
        long numericPid = toNumericPatientId(patient.getId(), patient.getUhid());
        Long tenantId = tenant.getId();

        List<Map<String, Object>> labReports = new ArrayList<>();
        for (LabOrder order : labOrderRepository.findByPatientIdAndTenantIdOrderByOrderedAtDesc(numericPid, tenantId)) {
            if (!isLabOrderVisibleToPatient(order)) {
                continue;
            }
            List<LabResult> releasedResults = verifiedReleasedResults(order.getId(), tenantId);
            if (releasedResults.isEmpty()) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", order.getId());
            row.put("testName", order.getTest() != null ? order.getTest().getName() : "Lab Test");
            row.put("category", order.getTest() != null ? order.getTest().getCategory() : null);
            row.put("specimen", order.getSpecimen());
            row.put("status", order.getStatus().name());
            row.put("orderedAt", order.getOrderedAt());
            row.put("releasedAt", releasedResults.get(0).getReleasedAt());
            row.put("parameterCount", releasedResults.size());
            labReports.add(row);
        }

        List<Map<String, Object>> radiologyReports = new ArrayList<>();
        for (RadiologyOrder order : radiologyOrderRepository.findByPatientIdForTenant(numericPid, tenantId)) {
            if (order.getStatus() != RadiologyOrderStatus.RELEASED) {
                continue;
            }
            RadiologyReport report = radiologyReportRepository.findByOrderIdAndIsCurrentTrue(order.getId())
                    .filter(r -> r.getSignedAt() != null)
                    .orElse(null);
            if (report == null) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", order.getId());
            row.put("modality", order.getModality() != null ? order.getModality().name() : null);
            row.put("studyDescription", order.getStudyDescription());
            row.put("accessionNumber", order.getAccessionNumber());
            row.put("status", order.getStatus().name());
            row.put("orderedAt", order.getOrderedAt());
            row.put("signedAt", report.getSignedAt());
            radiologyReports.add(row);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("labReports", labReports);
        out.put("radiologyReports", radiologyReports);
        return out;
    }

    @Transactional
    public Map<String, Object> getLabReportDetail(Tenant tenant, Patient patient, Long orderId, HttpServletRequest req) {
        long numericPid = toNumericPatientId(patient.getId(), patient.getUhid());
        LabOrder order = labOrderRepository.findByIdAndTenantId(orderId, tenant.getId())
                .filter(o -> Objects.equals(o.getPatientId(), numericPid))
                .filter(this::isLabOrderVisibleToPatient)
                .orElseThrow(() -> notFound("Lab report not found"));

        List<LabResult> results = verifiedReleasedResults(order.getId(), tenant.getId());
        if (results.isEmpty()) {
            throw notFound("Lab report not found");
        }

        logAccess(tenant, patient, "VIEW_LAB_REPORT:" + orderId, req);

        List<Map<String, Object>> items = new ArrayList<>();
        for (LabResult r : results) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("parameterName", r.getParameterName());
            row.put("resultValue", r.getResultValue());
            row.put("unit", r.getUnit());
            row.put("normalRange", r.getNormalRange());
            row.put("abnormal", Boolean.TRUE.equals(r.getIsAbnormal()));
            row.put("verifiedAt", r.getVerifiedAt());
            row.put("releasedAt", r.getReleasedAt());
            items.add(row);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", order.getId());
        out.put("testName", order.getTest() != null ? order.getTest().getName() : "Lab Test");
        out.put("category", order.getTest() != null ? order.getTest().getCategory() : null);
        out.put("specimen", order.getSpecimen());
        out.put("orderedAt", order.getOrderedAt());
        out.put("status", order.getStatus().name());
        out.put("results", items);
        return out;
    }

    @Transactional
    public Map<String, Object> getRadiologyReportDetail(Tenant tenant, Patient patient, Long orderId, HttpServletRequest req) {
        long numericPid = toNumericPatientId(patient.getId(), patient.getUhid());
        RadiologyOrder order = radiologyOrderRepository.findByIdForTenant(orderId, tenant.getId())
                .filter(o -> Objects.equals(o.getPatientId(), numericPid))
                .filter(o -> o.getStatus() == RadiologyOrderStatus.RELEASED)
                .orElseThrow(() -> notFound("Radiology report not found"));

        RadiologyReport report = radiologyReportRepository.findByOrderIdAndIsCurrentTrue(order.getId())
                .filter(r -> r.getSignedAt() != null)
                .orElseThrow(() -> notFound("Radiology report not found"));

        logAccess(tenant, patient, "VIEW_RADIOLOGY_REPORT:" + orderId, req);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", order.getId());
        out.put("modality", order.getModality() != null ? order.getModality().name() : null);
        out.put("studyDescription", order.getStudyDescription());
        out.put("accessionNumber", order.getAccessionNumber());
        out.put("orderedAt", order.getOrderedAt());
        out.put("status", order.getStatus().name());
        out.put("findings", report.getFindings());
        out.put("impression", report.getImpression());
        out.put("recommendations", report.getRecommendations());
        out.put("reportedAt", report.getReportedAt());
        out.put("signedAt", report.getSignedAt());
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getPrescriptions(Tenant tenant, Patient patient) {
        List<MedicationOrder> all = medicationOrderRepository
                .findByPatientIdAndTenantIdOrderByOrderedAtDesc(patient.getId(), String.valueOf(tenant.getId()));

        List<Map<String, Object>> current = new ArrayList<>();
        List<Map<String, Object>> past = new ArrayList<>();

        for (MedicationOrder m : all) {
            if (m.getStatus() == MedStatus.CANCELLED) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", m.getId());
            row.put("drugName", m.getDrugName());
            row.put("genericName", m.getGenericName());
            row.put("dose", m.getDose());
            row.put("doseUnit", m.getDoseUnit());
            row.put("route", m.getRoute() != null ? m.getRoute().name() : null);
            row.put("frequency", m.getFrequency());
            row.put("durationDays", m.getDurationDays());
            row.put("instructions", m.getInstructions());
            row.put("status", m.getStatus() != null ? m.getStatus().name() : null);
            row.put("startDate", m.getStartDate());
            row.put("endDate", m.getEndDate());
            row.put("orderedAt", m.getOrderedAt());

            if (m.getStatus() == MedStatus.ACTIVE) {
                current.add(row);
            } else {
                past.add(row);
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("current", current);
        out.put("past", past);
        return out;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> getVisits(Tenant tenant, Patient patient) {
        String tidStr = String.valueOf(tenant.getId());
        List<Encounter> encounters = encounterRepository
                .findByPatientIdAndTenantIdOrderByOpenedAtDesc(patient.getId(), tidStr);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Encounter e : encounters) {
            if (e.getStatus() == EncounterStatus.CANCELLED) {
                continue;
            }
            out.add(toVisitSummary(e, tidStr));
        }
        return out;
    }

    @Transactional
    public Map<String, Object> getVisitDetail(Tenant tenant, Patient patient, UUID encounterId, HttpServletRequest req) {
        String tidStr = String.valueOf(tenant.getId());
        Encounter encounter = encounterRepository.findByIdAndTenantId(encounterId, tidStr)
                .filter(e -> patient.getId().equals(e.getPatientId()))
                .filter(e -> e.getStatus() != EncounterStatus.CANCELLED)
                .orElseThrow(() -> notFound("Visit summary not found"));

        logAccess(tenant, patient, "VIEW_VISIT_SUMMARY:" + encounterId, req);
        return toVisitSummary(encounter, tidStr);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> getBills(Tenant tenant, Patient patient) {
        UUID tenantUuid = new UUID(0L, tenant.getId());
        List<Invoice> invoices = invoiceRepository
                .findByTenantIdAndPatientIdOrderByCreatedAtDesc(tenantUuid, patient.getId());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Invoice inv : invoices) {
            if (inv.getStatus() == InvoiceStatus.DRAFT) {
                continue;
            }
            out.add(toInvoiceSummary(inv, false, tenantUuid));
        }
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getBillDetail(Tenant tenant, Patient patient, UUID invoiceId) {
        UUID tenantUuid = new UUID(0L, tenant.getId());
        Invoice inv = invoiceRepository.findByIdAndTenantId(invoiceId, tenantUuid)
                .filter(i -> patient.getId().equals(i.getPatientId()))
                .filter(i -> i.getStatus() != InvoiceStatus.DRAFT)
                .orElseThrow(() -> notFound("Invoice not found"));
        return toInvoiceSummary(inv, true, tenantUuid);
    }

    private Map<String, Object> toVisitSummary(Encounter e, String tidStr) {
        List<Diagnosis> diagnoses = diagnosisRepository
                .findByEncounterIdAndTenantIdOrderByIsPrimaryDescDiagnosedAtDesc(e.getId(), tidStr);
        List<Map<String, Object>> diagList = new ArrayList<>();
        for (Diagnosis d : diagnoses) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("icd10Code", d.getIcd10Code());
            row.put("description", d.getDescription());
            row.put("diagnosisType", d.getDiagnosisType());
            row.put("primary", Boolean.TRUE.equals(d.getIsPrimary()));
            diagList.add(row);
        }

        // Only medication instructions — never SOAP or internal clinical_notes
        List<String> advice = medicationOrderRepository
                .findByEncounterIdAndTenantIdOrderByOrderedAtDesc(e.getId(), tidStr)
                .stream()
                .filter(m -> m.getStatus() != MedStatus.CANCELLED)
                .map(MedicationOrder::getInstructions)
                .filter(s -> s != null && !s.isBlank())
                .distinct()
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", e.getId());
        out.put("date", e.getOpenedAt());
        out.put("closedAt", e.getClosedAt());
        out.put("encounterType", e.getEncounterType() != null ? e.getEncounterType().name() : null);
        out.put("status", e.getStatus() != null ? e.getStatus().name() : null);
        out.put("doctorName", resolveDoctorName(e.getAttendingDoctorId()));
        out.put("departmentName", resolveDepartmentName(e.getDepartmentId()));
        out.put("diagnoses", diagList);
        out.put("advice", advice);
        return out;
    }

    private Map<String, Object> toInvoiceSummary(Invoice inv, boolean includePayments, UUID tenantUuid) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", inv.getId());
        out.put("invoiceNumber", inv.getInvoiceNumber());
        out.put("invoiceType", inv.getInvoiceType() != null ? inv.getInvoiceType().name() : null);
        out.put("status", inv.getStatus() != null ? inv.getStatus().name() : null);
        out.put("payerType", inv.getPayerType() != null ? inv.getPayerType().name() : null);
        out.put("currency", inv.getCurrency());
        out.put("grossAmount", inv.getGrossAmount());
        out.put("discountAmount", inv.getDiscountAmount());
        out.put("taxAmount", inv.getTaxAmount());
        out.put("netAmount", inv.getNetAmount());
        out.put("paidAmount", inv.getPaidAmount());
        out.put("balanceDue", inv.getBalanceDue());
        out.put("issuedAt", inv.getIssuedAt());
        out.put("dueAt", inv.getDueAt());

        if (includePayments) {
            List<Payment> payments = paymentRepository
                    .findByTenantIdAndInvoiceIdOrderByCreatedAtAsc(tenantUuid, inv.getId());
            List<Map<String, Object>> payList = new ArrayList<>();
            for (Payment p : payments) {
                Map<String, Object> prow = new LinkedHashMap<>();
                prow.put("id", p.getId());
                prow.put("amount", p.getAmount());
                prow.put("paymentMethod", p.getPaymentMethod() != null ? p.getPaymentMethod().name() : null);
                prow.put("status", p.getStatus() != null ? p.getStatus().name() : null);
                prow.put("refund", p.isRefund());
                prow.put("referenceNumber", p.getReferenceNumber());
                prow.put("createdAt", p.getCreatedAt());
                payList.add(prow);
            }
            out.put("payments", payList);
        }
        return out;
    }

    private boolean isLabOrderVisibleToPatient(LabOrder order) {
        return order.getStatus() == LabOrderStatus.APPROVED || order.getStatus() == LabOrderStatus.RELEASED;
    }

    private List<LabResult> verifiedReleasedResults(Long orderId, Long tenantId) {
        return labResultRepository.findByOrderIdAndTenantIdAndIsLatestTrueOrderByIdAsc(orderId, tenantId)
                .stream()
                .filter(r -> r.getVerifiedAt() != null && r.getReleasedAt() != null)
                .toList();
    }

    private String resolveDoctorName(UUID doctorUuid) {
        if (doctorUuid == null || doctorUuid.getMostSignificantBits() != 0L) {
            return null;
        }
        long userId = doctorUuid.getLeastSignificantBits();
        return userRepository.findByIdAndDeletedAtIsNull(userId)
                .map(User::getFullName)
                .orElse(null);
    }

    private String resolveDepartmentName(String deptIdRaw) {
        if (deptIdRaw == null || !deptIdRaw.trim().matches("\\d+")) {
            return null;
        }
        long deptId = Long.parseLong(deptIdRaw.trim());
        return departmentRepository.findById(deptId)
                .map(Department::getName)
                .orElse(null);
    }

    private void logAccess(Tenant tenant, Patient patient, String action, HttpServletRequest req) {
        String ip = clientIpResolver.resolve(req);
        accessLogRepository.save(PatientAccessLog.builder()
                .tenantId(tenant.getId())
                .patientId(patient.getId().toString())
                .action(action)
                .ip(ip != null ? ip : "unknown")
                .createdAt(Instant.now())
                .build());
    }

    private String buildPatientFullName(Patient p) {
        return List.of(
                        p.getFirstName() != null ? p.getFirstName().trim() : "",
                        p.getMiddleName() != null ? p.getMiddleName().trim() : "",
                        p.getLastName() != null ? p.getLastName().trim() : ""
                )
                .stream()
                .filter(s -> !s.isEmpty())
                .reduce((a, b) -> a + " " + b)
                .orElse(p.getUhid());
    }

    private long toNumericPatientId(UUID uuid, String uhid) {
        return PatientNumericId.fromUuidAndUhid(uuid, uhid);
    }

    private HospitalDomainException notFound(String msg) {
        return new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", msg);
    }
}
