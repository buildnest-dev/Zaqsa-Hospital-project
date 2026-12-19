package com.zaqsa.hospital.publicportal;

import com.zaqsa.hospital.appointment.dto.AppointmentDto;
import com.zaqsa.hospital.appointment.dto.BookAppointmentRequest;
import com.zaqsa.hospital.appointment.dto.QueueDtos.DemoDoctorQueueSeed;
import com.zaqsa.hospital.appointment.dto.QueueDtos.DemoQueueResetRequest;
import com.zaqsa.hospital.appointment.dto.QueueDtos.DemoQueueTokenSeed;
import com.zaqsa.hospital.appointment.dto.QueueDtos.IssueTokenRequest;
import com.zaqsa.hospital.appointment.dto.QueueDtos.PublicDoctorStatusDto;
import com.zaqsa.hospital.appointment.dto.QueueDtos.PublicTrackedTokenDto;
import com.zaqsa.hospital.appointment.dto.QueueDtos.QueueTokenDto;
import com.zaqsa.hospital.appointment.dto.SlotDto;
import com.zaqsa.hospital.appointment.entity.AppointmentSource;
import com.zaqsa.hospital.appointment.entity.AppointmentType;
import com.zaqsa.hospital.appointment.entity.QueueSessionStatus;
import com.zaqsa.hospital.appointment.entity.QueueTokenSource;
import com.zaqsa.hospital.appointment.entity.QueueTokenStatus;
import com.zaqsa.hospital.appointment.service.AppointmentService;
import com.zaqsa.hospital.appointment.service.QueueService;
import com.zaqsa.hospital.appointment.service.SlotService;
import com.zaqsa.hospital.auth.dto.SuperAdminDtos.EntitlementsDto;
import com.zaqsa.hospital.auth.dto.SuperAdminDtos.TenantSummaryDto;
import com.zaqsa.hospital.auth.entity.Branch;
import com.zaqsa.hospital.auth.entity.Department;
import com.zaqsa.hospital.auth.entity.Role;
import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.auth.service.OrgService;
import com.zaqsa.hospital.auth.service.SubscriptionService;
import com.zaqsa.hospital.patient.dto.PagedResponse;
import com.zaqsa.hospital.patient.dto.PatientDto;
import com.zaqsa.hospital.patient.dto.PatientRegistrationRequest;
import com.zaqsa.hospital.patient.dto.PatientSearchResponse;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.exception.DuplicatePatientException;
import com.zaqsa.hospital.patient.exception.PatientNotFoundException;
import com.zaqsa.hospital.patient.service.PatientService;
import com.zaqsa.hospital.shared.config.RedisConfig;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.TenantContext;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * In-process replacement for api-gateway's /public/* and demo queue reset orchestrators.
 * Calls auth, patient, and appointment services directly within a scoped TenantContext.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PublicPortalService {

    private static final String PUBLIC_GENERIC_LOOKUP_ERROR = "We could not find a matching patient";
    private static final Set<String> PUBLIC_CLINICAL_DEPT_TYPES = Set.of("OPD", "EMERGENCY", "IPD", "ICU");
    private static final Set<String> PUBLIC_PRIMARY_DOCTOR_ROLES =
            Set.of("DOCTOR", "ATTENDING_PHYSICIAN", "SENIOR_CLINICIAN", "SURGEON");

    private final TenantRepository tenantRepository;
    private final SubscriptionService subscriptionService;
    private final OrgService orgService;
    private final PatientService patientService;
    private final SlotService slotService;
    private final AppointmentService appointmentService;
    private final QueueService queueService;
    private final RedisConfig.SafeRedisOperations redisOperations;

    @Value("${app.env:development}")
    private String appEnv;

    @Value("${app.public-default-tenant-id:1}")
    private Long publicDefaultTenantId;

    @Value("${app.public-default-tenant-slug:}")
    private String publicDefaultTenantSlug;

    public Long resolvePublicTenantId(HttpServletRequest req, String hospitalParam, String tenantIdParam) {
        boolean isProd = "production".equalsIgnoreCase(appEnv);
        if (!isProd && tenantIdParam != null && !tenantIdParam.isBlank()) {
            try {
                return Long.parseLong(tenantIdParam.trim());
            } catch (NumberFormatException ignored) {
                // fall through
            }
        }

        String rawHost = firstNonBlank(
                req.getHeader("X-Forwarded-Host"),
                req.getHeader("Host")
        );
        if (rawHost != null) {
            rawHost = rawHost.split(":")[0].toLowerCase(Locale.ROOT);
        }
        String sub = "";
        if (rawHost != null
                && !rawHost.startsWith("localhost")
                && !rawHost.matches("^\\d+\\.\\d+\\.\\d+\\.\\d+$")) {
            sub = rawHost.split("\\.")[0];
        }

        boolean explicitHospitalSlug = hospitalParam != null && !hospitalParam.isBlank();
        String slugHint = "";
        if (explicitHospitalSlug) {
            slugHint = hospitalParam.trim().toLowerCase(Locale.ROOT);
        } else if (!sub.isEmpty() && !Set.of("www", "app", "api").contains(sub)) {
            slugHint = sub;
        } else if (publicDefaultTenantSlug != null && !publicDefaultTenantSlug.isBlank()) {
            slugHint = publicDefaultTenantSlug.trim().toLowerCase(Locale.ROOT);
        }

        List<Tenant> allTenants = tenantRepository.findAllByDeletedAtIsNullOrderByIdAsc();
        if (!slugHint.isEmpty()) {
            final String targetSlug = slugHint;
            for (Tenant t : allTenants) {
                if (t.getSlug() != null && t.getSlug().trim().equalsIgnoreCase(targetSlug)) {
                    return t.getId();
                }
            }
            if (explicitHospitalSlug) {
                throw new HospitalDomainException(
                        HttpStatus.NOT_FOUND,
                        "Hospital Not Found",
                        "Hospital not found"
                );
            }
        }

        if (publicDefaultTenantSlug != null && !publicDefaultTenantSlug.isBlank()) {
            String fallbackSlug = publicDefaultTenantSlug.trim().toLowerCase(Locale.ROOT);
            for (Tenant t : allTenants) {
                if (t.getSlug() != null && t.getSlug().trim().equalsIgnoreCase(fallbackSlug)) {
                    return t.getId();
                }
            }
        }

        return publicDefaultTenantId != null ? publicDefaultTenantId : 1L;
    }

    public Map<String, Object> fetchPublicHospitalBundle(Long tenantId) {
        EntitlementsDto ent = subscriptionService.getEntitlements(tenantId);
        if (ent != null && ("SUSPENDED".equalsIgnoreCase(ent.getTenantStatus())
                || (ent.getFeatureMap() != null && Boolean.FALSE.equals(ent.getFeatureMap().get("PUBLIC_PORTAL"))))) {
            throw new HospitalDomainException(
                    HttpStatus.FORBIDDEN,
                    "Portal Disabled",
                    "Public online portal is disabled for this hospital subscription."
            );
        }

        TenantSummaryDto tenant = null;
        try {
            tenant = subscriptionService.getTenantSummary(tenantId);
        } catch (Exception ignored) {
            // Fall back to entitlements defaults when tenant summary is absent
        }

        if (tenant != null && "SUSPENDED".equalsIgnoreCase(tenant.getStatus())) {
            throw new HospitalDomainException(
                    HttpStatus.FORBIDDEN,
                    "Portal Unavailable",
                    "Public online portal is unavailable for this hospital."
            );
        }

        List<Branch> rawBranches = orgService.listBranches(tenantId);
        List<Map<String, Object>> activeBranches = new ArrayList<>();
        Map<Long, Map<String, Object>> branchById = new LinkedHashMap<>();

        for (Branch b : rawBranches) {
            if (Boolean.FALSE.equals(b.getIsActive())) {
                continue;
            }
            Map<String, Object> bm = new LinkedHashMap<>();
            bm.put("id", b.getId());
            bm.put("name", b.getName());
            bm.put("code", b.getCode());
            bm.put("address", b.getAddress());
            bm.put("city", b.getCity());
            bm.put("state", b.getState());
            bm.put("pincode", b.getPincode());
            bm.put("phone", b.getPhone());
            bm.put("email", b.getEmail());
            bm.put("area", b.getArea());
            bm.put("imageUrl", b.getImageUrl());
            bm.put("bedCapacity", b.getBedCapacity() != null && b.getBedCapacity() > 0 ? b.getBedCapacity().intValue() : null);
            activeBranches.add(bm);
            branchById.put(b.getId(), bm);
        }

        List<Long> branchIds = activeBranches.isEmpty()
                ? List.of(1L)
                : activeBranches.stream().map(b -> ((Number) b.get("id")).longValue()).toList();

        List<Map<String, Object>> rawDepts = new ArrayList<>();
        Map<Long, Map<String, Object>> deptById = new LinkedHashMap<>();
        for (Long bid : branchIds) {
            for (Department d : orgService.listDepartments(bid)) {
                String type = d.getType() != null ? d.getType().name().toUpperCase(Locale.ROOT) : "";
                if (!Boolean.FALSE.equals(d.getIsActive()) && PUBLIC_CLINICAL_DEPT_TYPES.contains(type)) {
                    Long deptBranchId = d.getBranchId() != null ? d.getBranchId() : bid;
                    Map<String, Object> dm = new LinkedHashMap<>();
                    dm.put("id", d.getId());
                    dm.put("branchId", deptBranchId);
                    Map<String, Object> branchMeta = branchById.get(deptBranchId);
                    dm.put("branchName", branchMeta != null ? branchMeta.get("name") : null);
                    dm.put("name", d.getName());
                    dm.put("code", d.getCode());
                    dm.put("type", type);
                    dm.put("summary", d.getSummary());
                    dm.put("description", d.getDescription());
                    dm.put("iconKey", d.getIconKey());
                    rawDepts.add(dm);
                    deptById.put(d.getId(), dm);
                }
            }
        }

        Map<Long, Map<String, Object>> hrByUserId = new HashMap<>();
        for (Map<String, Object> sp : orgService.listStaffProfilesForTenant(tenantId)) {
            Object uid = sp.get("userId");
            if (uid instanceof Number n) {
                hrByUserId.put(n.longValue(), sp);
            }
        }

        List<User> rawUsers = orgService.listUsers(tenantId, PageRequest.of(0, 200)).getContent();
        List<Map<String, Object>> doctors = new ArrayList<>();
        Long fallbackDeptId = !rawDepts.isEmpty() ? ((Number) rawDepts.get(0).get("id")).longValue() : 1L;
        Long fallbackBranchId = !activeBranches.isEmpty() ? ((Number) activeBranches.get(0).get("id")).longValue() : null;

        for (User u : rawUsers) {
            if (!isPublicDoctorUser(u)) {
                continue;
            }
            Map<String, Object> dept = u.getDepartmentId() != null ? deptById.get(u.getDepartmentId()) : null;
            Map<String, Object> hr = hrByUserId.get(u.getId());
            Long bId = u.getBranchId();
            if (bId == null && dept != null && dept.get("branchId") instanceof Number n) {
                bId = n.longValue();
            }
            if (bId == null) {
                bId = fallbackBranchId;
            }

            Map<String, Object> doc = new LinkedHashMap<>();
            doc.put("id", u.getId());
            doc.put("fullName", u.getFullName());
            doc.put("branchId", bId);
            doc.put("branchName", bId != null && branchById.get(bId) != null ? branchById.get(bId).get("name") : null);
            doc.put("departmentId", u.getDepartmentId() != null ? u.getDepartmentId() : fallbackDeptId);
            doc.put("departmentName", dept != null ? dept.get("name") : null);
            doc.put("departmentCode", dept != null ? dept.get("code") : null);
            doc.put("departmentType", dept != null ? dept.get("type") : null);
            doc.put("designation", hr != null ? hr.get("designation") : null);
            doc.put("specialization", hr != null ? hr.get("specialization") : null);
            doc.put("qualification", hr != null ? hr.get("qualification") : null);
            doc.put("experienceYears", hr != null ? hr.get("experienceYears") : null);
            doc.put("clinicalFocus", hr != null ? hr.get("clinicalFocus") : null);
            doc.put("languagesSpoken", hr != null ? hr.get("languagesSpoken") : null);
            doc.put("photoUrl", hr != null ? hr.get("photoUrl") : null);
            doctors.add(doc);
        }

        List<Map<String, Object>> departments = new ArrayList<>();
        for (Map<String, Object> d : rawDepts) {
            long deptId = ((Number) d.get("id")).longValue();
            long docCount = doctors.stream()
                    .filter(doc -> Objects.equals(((Number) doc.get("departmentId")).longValue(), deptId))
                    .count();
            Map<String, Object> copy = new LinkedHashMap<>(d);
            copy.put("doctorCount", docCount);
            departments.add(copy);
        }

        int bedSum = activeBranches.stream()
                .map(b -> (Integer) b.get("bedCapacity"))
                .filter(Objects::nonNull)
                .mapToInt(Integer::intValue)
                .sum();

        Map<String, Object> hospital = new LinkedHashMap<>();
        hospital.put("name", tenant != null && tenant.getName() != null
                ? tenant.getName()
                : (ent != null && ent.getTenantName() != null ? ent.getTenantName() : "Hospital Portal"));
        hospital.put("slug", tenant != null ? tenant.getSlug() : null);
        hospital.put("contactEmail", tenant != null ? tenant.getContactEmail() : null);
        hospital.put("contactPhone", tenant != null ? tenant.getContactPhone() : null);
        hospital.put("address", tenant != null ? tenant.getAddress() : null);
        hospital.put("queueMode", tenant != null
                ? Boolean.TRUE.equals(tenant.getQueueMode())
                : (ent != null && Boolean.TRUE.equals(ent.getQueueMode())));
        hospital.put("queueOpeningMinutesBefore", tenant != null && tenant.getQueueOpeningMinutesBefore() != null
                ? tenant.getQueueOpeningMinutesBefore()
                : (ent != null && ent.getQueueOpeningMinutesBefore() != null ? ent.getQueueOpeningMinutesBefore() : 60));
        hospital.put("timezone", tenant != null && tenant.getTimezone() != null
                ? tenant.getTimezone()
                : (ent != null && ent.getTimezone() != null ? ent.getTimezone() : "Asia/Kolkata"));
        hospital.put("isDemo", tenant != null
                ? Boolean.TRUE.equals(tenant.getIsDemo())
                : (ent != null && Boolean.TRUE.equals(ent.getIsDemo())));
        hospital.put("demoIgnoreSessionHours", tenant != null
                ? Boolean.TRUE.equals(tenant.getDemoIgnoreSessionHours())
                : (ent != null && Boolean.TRUE.equals(ent.getDemoIgnoreSessionHours())));
        hospital.put("tagline", tenant != null ? tenant.getTagline() : null);
        hospital.put("aboutText", tenant != null ? tenant.getAboutText() : null);
        hospital.put("heroHeadline", tenant != null ? tenant.getHeroHeadline() : null);
        hospital.put("heroSubline", tenant != null ? tenant.getHeroSubline() : null);
        hospital.put("heroImageUrl", tenant != null ? tenant.getHeroImageUrl() : null);
        hospital.put("campusImageUrl", tenant != null ? tenant.getCampusImageUrl() : null);
        hospital.put("logoUrl", tenant != null ? tenant.getLogoUrl() : null);
        hospital.put("establishedYear", tenant != null ? tenant.getEstablishedYear() : null);
        hospital.put("facilities", tenant != null && tenant.getFacilities() != null ? tenant.getFacilities() : Collections.emptyList());
        hospital.put("emergencyPhone", tenant != null ? tenant.getEmergencyPhone() : null);
        hospital.put("bookingPhone", tenant != null ? tenant.getBookingPhone() : null);
        hospital.put("admissionPhone", tenant != null ? tenant.getAdmissionPhone() : null);

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("totalBeds", bedSum > 0 ? bedSum : null);
        stats.put("branchCount", !activeBranches.isEmpty() ? activeBranches.size() : null);
        stats.put("departmentCount", !departments.isEmpty() ? departments.size() : null);
        stats.put("doctorCount", !doctors.isEmpty() ? doctors.size() : null);

        Map<String, Object> bundle = new LinkedHashMap<>();
        bundle.put("hospital", hospital);
        bundle.put("branches", activeBranches);
        bundle.put("departments", departments);
        bundle.put("doctors", doctors);
        bundle.put("stats", stats);
        return bundle;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> getPublicCatalog(Long tenantId, Long branchId) {
        EntitlementsDto ent = subscriptionService.getEntitlements(tenantId);
        if (ent != null && ("SUSPENDED".equalsIgnoreCase(ent.getTenantStatus())
                || (ent.getFeatureMap() != null && Boolean.FALSE.equals(ent.getFeatureMap().get("PUBLIC_PORTAL"))))) {
            throw new HospitalDomainException(
                    HttpStatus.FORBIDDEN,
                    "Portal Disabled",
                    "Public online portal is disabled for this hospital subscription."
            );
        }

        List<Map<String, Object>> safeDepts = new ArrayList<>();
        for (Department d : orgService.listDepartments(branchId)) {
            String type = d.getType() != null ? d.getType().name().toUpperCase(Locale.ROOT) : "";
            if (!Boolean.FALSE.equals(d.getIsActive()) && PUBLIC_CLINICAL_DEPT_TYPES.contains(type)) {
                Map<String, Object> dm = new LinkedHashMap<>();
                dm.put("id", d.getId());
                dm.put("name", d.getName());
                dm.put("code", d.getCode());
                dm.put("type", type);
                safeDepts.add(dm);
            }
        }

        List<Map<String, Object>> safeDoctors = new ArrayList<>();
        for (User u : orgService.listUsers(tenantId, PageRequest.of(0, 100)).getContent()) {
            if (!isPublicDoctorUser(u)) {
                continue;
            }
            Map<String, Object> dm = new LinkedHashMap<>();
            dm.put("id", u.getId());
            dm.put("fullName", u.getFullName());
            dm.put("departmentId", u.getDepartmentId() != null ? u.getDepartmentId() : 1L);
            safeDoctors.add(dm);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("tenantId", tenantId);
        out.put("branchId", branchId);
        out.put("departments", safeDepts);
        out.put("doctors", safeDoctors);
        return out;
    }

    public List<Map<String, Object>> getPublicSlots(Long tenantId, Long doctorId, LocalDate date) {
        List<SlotDto> slots = TenantContext.runAsTenant(tenantId, () -> slotService.getAvailableSlots(doctorId, date));
        List<Map<String, Object>> out = new ArrayList<>();
        for (SlotDto s : slots) {
            if (Boolean.TRUE.equals(s.getIsBlocked())) {
                continue;
            }
            if (s.getAvailableCapacity() != null && s.getAvailableCapacity() <= 0) {
                continue;
            }
            Map<String, Object> sm = new LinkedHashMap<>();
            sm.put("id", s.getId());
            sm.put("doctorId", s.getDoctorId());
            sm.put("departmentId", s.getDepartmentId());
            sm.put("slotDate", s.getSlotDate());
            sm.put("startTime", s.getStartTime());
            sm.put("endTime", s.getEndTime());
            sm.put("availableCapacity", s.getAvailableCapacity());
            sm.put("maxCapacity", s.getMaxCapacity());
            sm.put("slotType", s.getSlotType());
            out.add(sm);
        }
        return out;
    }

    public Map<String, Object> bookPublicAppointment(Long tenantId, Map<String, Object> body) {
        Long doctorId = toLong(body.get("doctorId"));
        Long departmentId = toLong(body.get("departmentId"));
        Long slotId = toLong(body.get("slotId"));
        String branchId = strOrDefault(body.get("branchId"), "1");

        if (slotId == null || doctorId == null || departmentId == null) {
            throw new HospitalDomainException(
                    HttpStatus.BAD_REQUEST,
                    "Bad Request",
                    "doctorId, departmentId, and slotId are required"
            );
        }

        return TenantContext.runAsTenant(tenantId, () -> {
            PatientDto patient;
            boolean isNewPatient = false;
            String uhidInput = str(body.get("patientUhid"));

            if (uhidInput != null && !uhidInput.isBlank()) {
                String uhid = uhidInput.trim().toUpperCase(Locale.ROOT);
                patient = patientService.findByUhid(uhid);
            } else {
                String firstName = str(body.get("firstName"));
                String lastName = str(body.get("lastName"));
                String phone = normalizePhoneInput(str(body.get("phone")));
                String dob = str(body.get("dateOfBirth"));
                String genderStr = str(body.get("gender"));
                if (isBlank(firstName) || isBlank(lastName) || isBlank(phone) || isBlank(dob) || isBlank(genderStr)) {
                    throw new HospitalDomainException(
                            HttpStatus.BAD_REQUEST,
                            "Bad Request",
                            "firstName, lastName, phone, dateOfBirth, and gender are required for new patient registration"
                    );
                }

                PatientRegistrationRequest regReq = PatientRegistrationRequest.builder()
                        .branchId(branchId)
                        .branchCode("MUM")
                        .firstName(firstName.trim())
                        .lastName(lastName.trim())
                        .dateOfBirth(LocalDate.parse(dob.trim()))
                        .gender(Patient.Gender.valueOf(genderStr.trim().toUpperCase(Locale.ROOT)))
                        .phone(phone)
                        .email(str(body.get("email")))
                        .bloodGroup(str(body.get("bloodGroup")))
                        .city(str(body.get("city")))
                        .build();

                try {
                    patient = patientService.register(regReq);
                    isNewPatient = true;
                } catch (DuplicatePatientException dup) {
                    PagedResponse<PatientSearchResponse> search = patientService.search(phone, PageRequest.of(0, 5));
                    PatientSearchResponse matched = search.getContent().stream()
                            .filter(m -> Objects.equals(str(m.getPhone()), phone)
                                    && m.getDateOfBirth() != null
                                    && m.getDateOfBirth().toString().equals(dob.trim())
                                    && m.getLastName() != null
                                    && m.getLastName().trim().equalsIgnoreCase(lastName.trim()))
                            .findFirst()
                            .orElseThrow(() -> new HospitalDomainException(
                                    HttpStatus.CONFLICT,
                                    "Duplicate Patient",
                                    "A patient profile with this phone/DOB already exists. Please use \"Returning Patient (UHID)\" to book."
                            ));
                    patient = patientService.findById(matched.getId());
                }
            }

            long numericPatientId = toNumericPatientId(patient.getId(), patient.getUhid());
            BookAppointmentRequest apptReq = BookAppointmentRequest.builder()
                    .patientId(numericPatientId)
                    .patientUhid(patient.getUhid())
                    .doctorId(doctorId)
                    .doctorName(str(body.get("doctorName")))
                    .departmentId(departmentId)
                    .departmentName(str(body.get("departmentName")))
                    .slotId(slotId)
                    .appointmentType(AppointmentType.SCHEDULED)
                    .source(AppointmentSource.ONLINE_PORTAL)
                    .branchId(branchId)
                    .chiefComplaint(str(body.get("chiefComplaint")))
                    .notes("Self-booked via Public Patient Portal")
                    .createdBy("PATIENT_SELF")
                    .build();

            AppointmentDto appt = appointmentService.book(apptReq);

            Map<String, Object> patientSummary = new LinkedHashMap<>();
            patientSummary.put("id", patient.getId());
            patientSummary.put("uhid", patient.getUhid());
            patientSummary.put("firstName", patient.getFirstName());
            patientSummary.put("lastName", patient.getLastName());
            patientSummary.put("phone", patient.getPhone());

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("isNewPatient", isNewPatient);
            out.put("patient", patientSummary);
            out.put("appointment", appt);
            return out;
        });
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> getPublicDoctorQueueStatus(Long tenantId, Long doctorId) {
        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        Map<String, Object> hospital = (Map<String, Object>) bundle.get("hospital");
        if (!Boolean.TRUE.equals(hospital.get("queueMode"))) {
            throw new HospitalDomainException(
                    HttpStatus.NOT_FOUND,
                    "Queue Disabled",
                    "OPD token queue is not enabled for this hospital"
            );
        }

        List<Map<String, Object>> doctors = (List<Map<String, Object>>) bundle.get("doctors");
        Map<String, Object> doctor = doctors.stream()
                .filter(d -> Objects.equals(toLong(d.get("id")), doctorId))
                .findFirst()
                .orElseThrow(() -> new HospitalDomainException(
                        HttpStatus.NOT_FOUND,
                        "Doctor Not Found",
                        "Doctor not found in active public directory"
                ));

        String timezone = strOrDefault(hospital.get("timezone"), "Asia/Kolkata");
        int openingMinutes = hospital.get("queueOpeningMinutesBefore") instanceof Number n ? n.intValue() : 60;
        boolean ignoreHours = Boolean.TRUE.equals(hospital.get("isDemo"))
                && Boolean.TRUE.equals(hospital.get("demoIgnoreSessionHours"));

        PublicDoctorStatusDto status = TenantContext.runAsTenant(tenantId,
                () -> queueService.getPublicDoctorStatus(doctorId, openingMinutes, timezone, ignoreHours));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("doctor", doctor);
        out.put("openingMinutesBefore", openingMinutes);
        out.put("doctorId", status.getDoctorId());
        out.put("date", status.getDate());
        out.put("timezone", status.getTimezone());
        out.put("weeklyTimings", status.getWeeklyTimings());
        out.put("sessions", status.getSessions());
        return out;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> getPublicDoctorDisplay(Long tenantId, Long doctorId) {
        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        Map<String, Object> hospital = (Map<String, Object>) bundle.get("hospital");
        if (!Boolean.TRUE.equals(hospital.get("queueMode"))) {
            throw new HospitalDomainException(
                    HttpStatus.NOT_FOUND,
                    "Queue Disabled",
                    "OPD token queue is not enabled for this hospital"
            );
        }

        List<Map<String, Object>> doctors = (List<Map<String, Object>>) bundle.get("doctors");
        Map<String, Object> doctor = doctors.stream()
                .filter(d -> Objects.equals(toLong(d.get("id")), doctorId))
                .findFirst()
                .orElseThrow(() -> new HospitalDomainException(
                        HttpStatus.NOT_FOUND,
                        "Doctor Not Found",
                        "Doctor not found in active public directory"
                ));

        String timezone = strOrDefault(hospital.get("timezone"), "Asia/Kolkata");
        int openingMinutes = hospital.get("queueOpeningMinutesBefore") instanceof Number n ? n.intValue() : 60;
        boolean ignoreHours = Boolean.TRUE.equals(hospital.get("isDemo"))
                && Boolean.TRUE.equals(hospital.get("demoIgnoreSessionHours"));

        PublicDoctorStatusDto status = TenantContext.runAsTenant(tenantId,
                () -> queueService.getPublicDoctorStatus(doctorId, openingMinutes, timezone, ignoreHours));

        Map<String, Object> safeHospital = new LinkedHashMap<>();
        safeHospital.put("name", hospital.get("name"));
        safeHospital.put("slug", hospital.get("slug"));

        Map<String, Object> safeDoctor = new LinkedHashMap<>();
        safeDoctor.put("id", doctor.get("id"));
        safeDoctor.put("fullName", doctor.get("fullName"));
        safeDoctor.put("departmentName", doctor.get("departmentName"));
        safeDoctor.put("branchName", doctor.get("branchName"));
        safeDoctor.put("designation", doctor.get("designation"));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("hospital", safeHospital);
        out.put("doctor", safeDoctor);
        out.put("date", status.getDate());
        out.put("timezone", status.getTimezone());
        out.put("sessions", status.getSessions());
        return out;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> issuePublicToken(Long tenantId, Map<String, Object> body, HttpServletRequest req) {
        if (hasHoneypotTripped(body)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Invalid submission");
        }
        Long doctorId = toLong(body.get("doctorId"));
        if (doctorId == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Please select a doctor");
        }

        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        Map<String, Object> hospital = (Map<String, Object>) bundle.get("hospital");
        if (!Boolean.TRUE.equals(hospital.get("queueMode"))) {
            throw new HospitalDomainException(
                    HttpStatus.NOT_FOUND,
                    "Queue Disabled",
                    "OPD token queue is not enabled for this hospital"
            );
        }

        List<Map<String, Object>> doctors = (List<Map<String, Object>>) bundle.get("doctors");
        Map<String, Object> doctor = doctors.stream()
                .filter(d -> Objects.equals(toLong(d.get("id")), doctorId))
                .findFirst()
                .orElseThrow(() -> new HospitalDomainException(
                        HttpStatus.NOT_FOUND,
                        "Doctor Not Found",
                        "Doctor not found in active public directory"
                ));

        List<Map<String, Object>> branches = (List<Map<String, Object>>) bundle.get("branches");
        Object targetBranchRef = body.get("branchId") != null ? body.get("branchId") : doctor.get("branchId");
        Map<String, Object> chosenBranch = branches.stream()
                .filter(b -> Objects.equals(toLong(b.get("id")), toLong(targetBranchRef)))
                .findFirst()
                .orElse(!branches.isEmpty() ? branches.get(0) : null);

        String branchId = chosenBranch != null && chosenBranch.get("id") != null
                ? String.valueOf(chosenBranch.get("id"))
                : strOrDefault(doctor.get("branchId"), "1");
        String branchCode = chosenBranch != null && chosenBranch.get("code") != null
                ? String.valueOf(chosenBranch.get("code")).toUpperCase(Locale.ROOT)
                : "MUM";

        return TenantContext.runAsTenant(tenantId, () -> {
            PatientDto patient;
            boolean isNewPatient = false;
            String uhidInput = str(body.get("patientUhid"));

            if (!isBlank(uhidInput)) {
                patient = verifyPatientByUhidAndLast4(tenantId, uhidInput, str(body.get("phoneLast4")), req);
            } else {
                String firstName = str(body.get("firstName"));
                String lastName = str(body.get("lastName"));
                String phone = normalizePhoneInput(str(body.get("phone")));
                String dob = str(body.get("dateOfBirth"));
                String genderStr = str(body.get("gender"));
                if (isBlank(firstName) || isBlank(lastName) || isBlank(phone) || isBlank(dob) || isBlank(genderStr)) {
                    throw new HospitalDomainException(
                            HttpStatus.BAD_REQUEST,
                            "Bad Request",
                            "First name, last name, phone, date of birth, and gender are required."
                    );
                }

                PatientRegistrationRequest regReq = PatientRegistrationRequest.builder()
                        .branchId(branchId)
                        .branchCode(branchCode)
                        .firstName(firstName.trim())
                        .lastName(lastName.trim())
                        .dateOfBirth(LocalDate.parse(dob.trim()))
                        .gender(Patient.Gender.valueOf(genderStr.trim().toUpperCase(Locale.ROOT)))
                        .phone(phone)
                        .email(str(body.get("email")))
                        .city(str(body.get("city")))
                        .build();
                try {
                    patient = patientService.register(regReq);
                    isNewPatient = true;
                } catch (DuplicatePatientException dup) {
                    throw new HospitalDomainException(
                            HttpStatus.CONFLICT,
                            "Duplicate Patient",
                            "An account with these details already exists. Switch to \"Returning patient (UHID)\" and verify with the last 4 digits of your phone number."
                    );
                }
            }

            String patientName = String.join(" ",
                    List.of(strOrDefault(patient.getFirstName(), ""), strOrDefault(patient.getLastName(), ""))
                            .stream().filter(s -> !s.isBlank()).toList()).trim();

            String chiefComplaint = str(body.get("chiefComplaint"));
            if (chiefComplaint != null && chiefComplaint.length() > 500) {
                chiefComplaint = chiefComplaint.substring(0, 500);
            }

            IssueTokenRequest issueReq = IssueTokenRequest.builder()
                    .doctorId(doctorId)
                    .doctorName(str(doctor.get("fullName")))
                    .departmentId(toLong(doctor.get("departmentId")))
                    .branchId(branchId)
                    .sessionId(toLong(body.get("sessionId")))
                    .patientId(String.valueOf(patient.getId()))
                    .patientUhid(patient.getUhid())
                    .patientName(patientName)
                    .source(QueueTokenSource.SELF)
                    .chiefComplaint(chiefComplaint)
                    .build();

            String timezone = strOrDefault(hospital.get("timezone"), "Asia/Kolkata");
            int openingMinutes = hospital.get("queueOpeningMinutesBefore") instanceof Number n ? n.intValue() : 60;
            boolean ignoreHours = Boolean.TRUE.equals(hospital.get("isDemo"))
                    && Boolean.TRUE.equals(hospital.get("demoIgnoreSessionHours"));

            QueueTokenDto token;
            try {
                token = queueService.issueToken(issueReq, openingMinutes, timezone, "0", ignoreHours);
            } catch (RuntimeException ex) {
                if (isNewPatient && ex instanceof HospitalDomainException hde) {
                    Map<String, Object> props = new LinkedHashMap<>(hde.getProperties());
                    props.put("registeredUhid", patient.getUhid());
                    throw new HospitalDomainException(
                            hde.getStatus(),
                            hde.getTitle(),
                            hde.getErrorType(),
                            hde.getMessage(),
                            props
                    );
                }
                throw ex;
            }

            Map<String, Object> safePatient = new LinkedHashMap<>();
            safePatient.put("uhid", patient.getUhid());
            safePatient.put("firstName", patient.getFirstName());

            Map<String, Object> safeToken = new LinkedHashMap<>();
            safeToken.put("id", token.getId());
            safeToken.put("formattedToken", token.getFormattedToken());
            safeToken.put("tokenNumber", token.getTokenNumber());
            safeToken.put("doctorId", token.getDoctorId());
            safeToken.put("doctorName", token.getDoctorName() != null ? token.getDoctorName() : doctor.get("fullName"));
            safeToken.put("departmentName", doctor.get("departmentName"));
            safeToken.put("branchName", chosenBranch != null ? chosenBranch.get("name") : doctor.get("branchName"));
            safeToken.put("sessionId", token.getSessionId());
            safeToken.put("sessionLabel", token.getSessionLabel());
            safeToken.put("sessionStartTime", token.getSessionStartTime());
            safeToken.put("sessionEndTime", token.getSessionEndTime());
            safeToken.put("queueDate", token.getQueueDate());
            safeToken.put("status", token.getStatus());

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("isNewPatient", isNewPatient);
            out.put("patient", safePatient);
            out.put("token", safeToken);
            return out;
        });
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> trackPublicTokens(Long tenantId, Map<String, Object> body, HttpServletRequest req) {
        if (hasHoneypotTripped(body)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Invalid submission");
        }
        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        Map<String, Object> hospital = (Map<String, Object>) bundle.get("hospital");
        if (!Boolean.TRUE.equals(hospital.get("queueMode"))) {
            throw new HospitalDomainException(
                    HttpStatus.NOT_FOUND,
                    "Queue Disabled",
                    "OPD token queue is not enabled for this hospital"
            );
        }

        String rawUhid = body.get("uhid") != null ? String.valueOf(body.get("uhid")) : str(body.get("patientUhid"));
        String timezone = strOrDefault(hospital.get("timezone"), "Asia/Kolkata");

        return TenantContext.runAsTenant(tenantId, () -> {
            PatientDto patient = verifyPatientByUhidAndLast4(tenantId, rawUhid, str(body.get("phoneLast4")), req);
            List<PublicTrackedTokenDto> tracked = queueService.trackPublicTokens(patient.getUhid(), timezone);

            List<Map<String, Object>> doctors = (List<Map<String, Object>>) bundle.get("doctors");
            Map<Long, Map<String, Object>> docMap = new HashMap<>();
            for (Map<String, Object> d : doctors) {
                Long did = toLong(d.get("id"));
                if (did != null) {
                    docMap.put(did, d);
                }
            }

            List<Map<String, Object>> enriched = new ArrayList<>();
            for (PublicTrackedTokenDto t : tracked) {
                Map<String, Object> doc = docMap.get(t.getDoctorId());
                Map<String, Object> tm = new LinkedHashMap<>();
                tm.put("tokenId", t.getTokenId());
                tm.put("tokenNumber", t.getTokenNumber());
                tm.put("formattedToken", t.getFormattedToken());
                tm.put("doctorId", t.getDoctorId());
                tm.put("doctorName", t.getDoctorName() != null
                        ? t.getDoctorName()
                        : (doc != null ? doc.get("fullName") : "Doctor #" + t.getDoctorId()));
                tm.put("departmentId", t.getDepartmentId());
                tm.put("departmentName", doc != null ? doc.get("departmentName") : null);
                tm.put("branchName", doc != null ? doc.get("branchName") : null);
                tm.put("sessionId", t.getSessionId());
                tm.put("sessionLabel", t.getSessionLabel());
                tm.put("sessionStartTime", t.getSessionStartTime());
                tm.put("sessionEndTime", t.getSessionEndTime());
                tm.put("queueDate", t.getQueueDate());
                tm.put("status", t.getStatus());
                tm.put("sessionStatus", t.getSessionStatus());
                tm.put("nowInChamberToken", t.getNowInChamberToken());
                tm.put("nextToken", t.getNextToken());
                tm.put("getReadyToken", t.getGetReadyToken());
                tm.put("patientsAhead", t.getPatientsAhead());
                tm.put("estimatedWaitMinutes", t.getEstimatedWaitMinutes());
                tm.put("estimatedAvgMinutes", t.getEstimatedAvgMinutes());
                tm.put("canCancel", t.isCanCancel());
                enriched.add(tm);
            }

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("uhid", patient.getUhid());
            out.put("timezone", timezone);
            out.put("tokens", enriched);
            return out;
        });
    }

    @SuppressWarnings("unchecked")
    public PublicTrackedTokenDto cancelPublicToken(Long tenantId, Map<String, Object> body, HttpServletRequest req) {
        if (hasHoneypotTripped(body)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Invalid submission");
        }
        Long tokenId = toLong(body.get("tokenId"));
        if (tokenId == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Token ID is required");
        }
        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        Map<String, Object> hospital = (Map<String, Object>) bundle.get("hospital");
        if (!Boolean.TRUE.equals(hospital.get("queueMode"))) {
            throw new HospitalDomainException(
                    HttpStatus.NOT_FOUND,
                    "Queue Disabled",
                    "OPD token queue is not enabled for this hospital"
            );
        }

        String rawUhid = body.get("uhid") != null ? String.valueOf(body.get("uhid")) : str(body.get("patientUhid"));
        String timezone = strOrDefault(hospital.get("timezone"), "Asia/Kolkata");

        return TenantContext.runAsTenant(tenantId, () -> {
            PatientDto patient = verifyPatientByUhidAndLast4(tenantId, rawUhid, str(body.get("phoneLast4")), req);
            return queueService.cancelPublicToken(tokenId, patient.getUhid(), timezone);
        });
    }

    @SuppressWarnings("unchecked")
    public DemoQueueResetRequest buildDemoQueueSnapshot(Long tenantId) {
        Map<String, Object> bundle = fetchPublicHospitalBundle(tenantId);
        List<Map<String, Object>> doctors = (List<Map<String, Object>>) bundle.get("doctors");

        List<PatientSearchResponse> patients = TenantContext.runAsTenant(tenantId,
                () -> patientService.search("", PageRequest.of(0, 25)).getContent());

        if (patients.isEmpty() || doctors.size() < 4) {
            return DemoQueueResetRequest.builder().doctors(Collections.emptyList()).build();
        }

        Map<String, Object> doc1 = findDoctorHint(doctors, "ananya", 0);
        Map<String, Object> doc2 = findDoctorHint(doctors, "imran", 1);
        Map<String, Object> doc3 = findDoctorHint(doctors, "kavita", 2);
        Map<String, Object> doc4 = findDoctorHint(doctors, "debashis", 3);

        List<String> complaintsCard = List.of(
                "BP review and chest tightness on exertion",
                "Follow-up ECG & lipid profile check",
                "Palpitations for 3 days",
                "Routine hypertension medication refill",
                "Breathlessness on stairs",
                "Diabetes & cardiac risk checkup",
                "Mild pedal oedema follow-up",
                "Annual cardiac wellness screening",
                "Raised blood pressure reading at home",
                "Dizziness on standing",
                "Post-medication follow-up",
                "Mild chest discomfort after meals",
                "Missed morning call — stepped out briefly"
        );

        List<DemoQueueTokenSeed> doc1Tokens = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            doc1Tokens.add(buildSeedToken(patients, i, i + 1, QueueTokenStatus.COMPLETED,
                    i % 2 == 0 ? QueueTokenSource.SELF : QueueTokenSource.RECEPTION,
                    complaintsCard.get(i), 95 - i * 8, 72 - i * 11, 62 - i * 11));
        }
        doc1Tokens.add(buildSeedToken(patients, 4, 5, QueueTokenStatus.IN_CONSULTATION,
                QueueTokenSource.SELF, complaintsCard.get(4), 48, 6, null));
        for (int idx = 0; idx < 7; idx++) {
            doc1Tokens.add(buildSeedToken(patients, 5 + idx, 6 + idx, QueueTokenStatus.WAITING,
                    idx % 2 == 0 ? QueueTokenSource.RECEPTION : QueueTokenSource.SELF,
                    complaintsCard.get(5 + idx), 42 - idx * 5, null, null));
        }
        doc1Tokens.add(buildSeedToken(patients, 12, 13, QueueTokenStatus.SKIPPED,
                QueueTokenSource.SELF, complaintsCard.get(12), 52, 26, null));

        List<String> orthoComplaints = List.of(
                "Right knee pain for 2 weeks",
                "Lower back stiffness",
                "Shoulder sprain follow-up",
                "Post-cast wrist check"
        );
        List<DemoQueueTokenSeed> doc2Tokens = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            doc2Tokens.add(buildSeedToken(patients, 13 + i, i + 1, QueueTokenStatus.WAITING,
                    i % 2 == 0 ? QueueTokenSource.SELF : QueueTokenSource.RECEPTION,
                    orthoComplaints.get(i), 28 - i * 5, null, null));
        }

        List<DemoQueueTokenSeed> doc3Tokens = List.of(
                buildSeedToken(patients, 17, 1, QueueTokenStatus.COMPLETED, QueueTokenSource.RECEPTION, "Migraine frequency review", 65, 45, 35),
                buildSeedToken(patients, 18, 2, QueueTokenStatus.COMPLETED, QueueTokenSource.SELF, "Numbness in fingers follow-up", 55, 33, 21),
                buildSeedToken(patients, 19, 3, QueueTokenStatus.WAITING, QueueTokenSource.SELF, "Recurrent tension headaches", 24, null, null),
                buildSeedToken(patients, 20, 4, QueueTokenStatus.WAITING, QueueTokenSource.RECEPTION, "Vertigo episode assessment", 18, null, null),
                buildSeedToken(patients, 21, 5, QueueTokenStatus.WAITING, QueueTokenSource.SELF, "Annual neuropathy review", 10, null, null)
        );

        List<String> gastroComplaints = List.of(
                "Acidity & reflux follow-up",
                "Fatty liver LFT review",
                "Post-meal bloating",
                "IBS dietary plan",
                "Epigastric discomfort",
                "Routine GI review"
        );
        List<DemoQueueTokenSeed> doc4Tokens = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            doc4Tokens.add(buildSeedToken(patients, 18 + i, i + 1, QueueTokenStatus.COMPLETED,
                    i % 2 == 0 ? QueueTokenSource.RECEPTION : QueueTokenSource.SELF,
                    gastroComplaints.get(i), 140 - i * 12, 120 - i * 13, 110 - i * 13));
        }

        return DemoQueueResetRequest.builder()
                .doctors(List.of(
                        buildDoctorSeed(doc1, QueueSessionStatus.RUNNING, doc1Tokens),
                        buildDoctorSeed(doc2, QueueSessionStatus.NOT_STARTED, doc2Tokens),
                        buildDoctorSeed(doc3, QueueSessionStatus.PAUSED, doc3Tokens),
                        buildDoctorSeed(doc4, QueueSessionStatus.CLOSED, doc4Tokens)
                ))
                .build();
    }

    private PatientDto verifyPatientByUhidAndLast4(Long tenantId, String rawUhid, String rawLast4, HttpServletRequest req) {
        String uhid = rawUhid != null ? rawUhid.trim().toUpperCase(Locale.ROOT) : "";
        String last4 = rawLast4 != null ? rawLast4.trim() : "";
        String ip = getClientIp(req);

        if (isPublicFailedAttemptThrottled(tenantId, uhid, ip)) {
            throw new HospitalDomainException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too Many Requests",
                    "Too many failed verification attempts. Please try again in a few minutes."
            );
        }
        if (uhid.isEmpty() || !last4.matches("^\\d{4}$")) {
            recordPublicFailedAttempt(tenantId, uhid.isEmpty() ? "missing" : uhid, ip);
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", PUBLIC_GENERIC_LOOKUP_ERROR);
        }

        long bucket = System.currentTimeMillis() / 60_000L;
        long uhidHits = redisOperations.incrWithTtl(
                "pub_q_uhid:" + tenantId + ":" + uhid + ":" + bucket,
                Duration.ofSeconds(70)
        );
        if (uhidHits > 25) {
            throw new HospitalDomainException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too Many Requests",
                    "Too many requests for this UHID. Please wait a moment."
            );
        }

        PatientDto patient;
        try {
            patient = patientService.findByUhid(uhid);
        } catch (PatientNotFoundException ex) {
            recordPublicFailedAttempt(tenantId, uhid, ip);
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", PUBLIC_GENERIC_LOOKUP_ERROR);
        }

        String phoneDigits = patient.getPhone() != null ? patient.getPhone().replaceAll("\\D", "") : "";
        if (phoneDigits.length() < 4 || !phoneDigits.substring(phoneDigits.length() - 4).equals(last4)) {
            recordPublicFailedAttempt(tenantId, uhid, ip);
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", PUBLIC_GENERIC_LOOKUP_ERROR);
        }

        redisOperations.delete("pub_q_fail_uhid:" + tenantId + ":" + uhid);
        return patient;
    }

    private boolean isPublicFailedAttemptThrottled(Long tenantId, String uhid, String ip) {
        if (!uhid.isEmpty()) {
            long c = parseCount(redisOperations.get("pub_q_fail_uhid:" + tenantId + ":" + uhid));
            if (c >= 6) {
                return true;
            }
        }
        if (ip != null && !ip.isBlank()) {
            long c = parseCount(redisOperations.get("pub_q_fail_ip:" + tenantId + ":" + ip));
            return c >= 6;
        }
        return false;
    }

    private void recordPublicFailedAttempt(Long tenantId, String uhid, String ip) {
        if (!uhid.isEmpty()) {
            redisOperations.incrWithTtl("pub_q_fail_uhid:" + tenantId + ":" + uhid, Duration.ofSeconds(300));
        }
        if (ip != null && !ip.isBlank()) {
            redisOperations.incrWithTtl("pub_q_fail_ip:" + tenantId + ":" + ip, Duration.ofSeconds(300));
        }
    }

    private long parseCount(String raw) {
        if (raw == null || raw.isBlank()) {
            return 0L;
        }
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException ex) {
            return 0L;
        }
    }

    private boolean isPublicDoctorUser(User u) {
        if (u == null || u.getStatus() != User.UserStatus.ACTIVE || u.getRoles() == null) {
            return false;
        }
        List<String> upper = u.getRoles().stream()
                .map(Role::getSlug)
                .filter(Objects::nonNull)
                .map(s -> s.toUpperCase(Locale.ROOT))
                .toList();
        if (upper.stream().anyMatch(PUBLIC_PRIMARY_DOCTOR_ROLES::contains)) {
            return true;
        }
        return u.getDepartmentId() != null && upper.contains("MEDICAL_DIRECTOR");
    }

    private boolean hasHoneypotTripped(Map<String, Object> body) {
        if (body == null) {
            return false;
        }
        return !isBlank(str(body.get("website")))
                || !isBlank(str(body.get("company")))
                || !isBlank(str(body.get("hp")));
    }

    private Map<String, Object> findDoctorHint(List<Map<String, Object>> doctors, String hint, int fallbackIdx) {
        return doctors.stream()
                .filter(d -> strOrDefault(d.get("fullName"), "").toLowerCase(Locale.ROOT).contains(hint))
                .findFirst()
                .orElse(doctors.get(fallbackIdx));
    }

    private DemoDoctorQueueSeed buildDoctorSeed(
            Map<String, Object> doc,
            QueueSessionStatus status,
            List<DemoQueueTokenSeed> tokens) {
        return DemoDoctorQueueSeed.builder()
                .doctorId(toLong(doc.get("id")))
                .doctorName(str(doc.get("fullName")))
                .departmentId(toLong(doc.get("departmentId")))
                .branchId(strOrDefault(doc.get("branchId"), "1"))
                .sessionStatus(status)
                .sessionLabel("Morning OPD")
                .tokens(tokens)
                .build();
    }

    private DemoQueueTokenSeed buildSeedToken(
            List<PatientSearchResponse> patients,
            int patientIndex,
            int tokenNumber,
            QueueTokenStatus status,
            QueueTokenSource source,
            String complaint,
            Integer issuedAgo,
            Integer calledAgo,
            Integer completedAgo) {
        PatientSearchResponse row = patients.get(patientIndex % patients.size());
        String fullName = String.join(" ",
                List.of(strOrDefault(row.getFirstName(), ""), strOrDefault(row.getLastName(), ""))
                        .stream().filter(s -> !s.isBlank()).toList()).trim();
        return DemoQueueTokenSeed.builder()
                .tokenNumber(tokenNumber)
                .patientId(String.valueOf(row.getId()))
                .patientUhid(row.getUhid())
                .patientName(fullName.isEmpty() ? row.getUhid() : fullName)
                .status(status)
                .source(source)
                .chiefComplaint(complaint)
                .issuedAgoMinutes(issuedAgo)
                .calledAgoMinutes(calledAgo)
                .completedAgoMinutes(completedAgo)
                .build();
    }

    private long toNumericPatientId(UUID uuid, String uhid) {
        if ("MUM2026000001".equals(uhid)) {
            return 1L;
        }
        String hex = uuid != null ? uuid.toString().replace("-", "") : "00000001";
        if (hex.length() > 8) {
            hex = hex.substring(0, 8);
        }
        try {
            long n = Long.parseLong(hex, 16);
            return (n % 900_000_000L) + 1000L;
        } catch (NumberFormatException ex) {
            return 1000L;
        }
    }

    private String getClientIp(HttpServletRequest req) {
        String fwd = req.getHeader("X-Forwarded-For");
        if (fwd != null && !fwd.isBlank()) {
            return fwd.split(",")[0].trim();
        }
        return req.getRemoteAddr() != null ? req.getRemoteAddr() : "unknown";
    }

    private String normalizePhoneInput(String raw) {
        return raw == null ? "" : raw.trim().replaceAll("[\\s()-]", "");
    }

    private String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) {
            return a;
        }
        return (b != null && !b.isBlank()) ? b : null;
    }

    private String str(Object o) {
        return o == null ? null : String.valueOf(o);
    }

    private String strOrDefault(Object o, String fallback) {
        String s = str(o);
        return (s != null && !s.isBlank()) ? s : fallback;
    }

    private Long toLong(Object o) {
        if (o == null) {
            return null;
        }
        if (o instanceof Number n) {
            return n.longValue();
        }
        try {
            String s = String.valueOf(o).trim();
            return s.isEmpty() ? null : Long.parseLong(s);
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
