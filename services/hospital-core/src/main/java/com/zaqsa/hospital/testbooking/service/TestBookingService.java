package com.zaqsa.hospital.testbooking.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.auth.repository.UserRepository;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.entity.LabPriority;
import com.zaqsa.hospital.lab.entity.LabTestMaster;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.lab.repository.LabTestMasterRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.radiology.entity.Modality;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.entity.RadiologyPriority;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.TenantContext;
import com.zaqsa.hospital.shared.security.TenantGuard;
import com.zaqsa.hospital.shared.util.PatientNumericId;
import com.zaqsa.hospital.testbooking.entity.TestBooking;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingSource;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingStatus;
import com.zaqsa.hospital.testbooking.entity.TestCatalogItem;
import com.zaqsa.hospital.testbooking.entity.TestCatalogItem.TestCategory;
import com.zaqsa.hospital.testbooking.repository.TestBookingRepository;
import com.zaqsa.hospital.testbooking.repository.TestCatalogRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

@Service
@RequiredArgsConstructor
public class TestBookingService {

    public static final ZoneId INDIA_ZONE = ZoneId.of("Asia/Kolkata");
    public static final String PAYMENT_NOTE = "Pay at the counter";
    private static final int MAX_ADVANCE_DAYS = 30;

    private static final Set<String> ADMIN_OR_RECEPTION = Set.of("HOSPITAL_ADMIN", "RECEPTIONIST");
    private static final Set<String> LAB_ROLES = Set.of("LAB_TECH", "PATHOLOGIST");
    private static final Set<String> RAD_ROLES = Set.of("RADIOLOGIST", "RADIOLOGY_TECH");
    private static final Set<String> DOCTOR_ROLES = Set.of(
            "DOCTOR", "ATTENDING_PHYSICIAN", "SENIOR_CLINICIAN", "RESIDENT", "SURGEON",
            "MEDICAL_DIRECTOR", "MEDICAL_SUPERINTENDENT"
    );

    private final TestCatalogRepository catalogRepository;
    private final TestBookingRepository bookingRepository;
    private final TestBookingAllocator allocator;
    private final TestBookingSyncService syncService;
    private final PatientRepository patientRepository;
    private final UserRepository userRepository;
    private final LabTestMasterRepository labTestMasterRepository;
    private final LabOrderRepository labOrderRepository;
    private final RadiologyOrderRepository radiologyOrderRepository;
    private final TenantGuard tenantGuard;

    // ── Patient Portal Methods (strict JWT tenantId + patientId) ────────────

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listCatalogForPatient(Tenant tenant) {
        return catalogRepository.findByTenantIdAndActiveTrueOrderByDepartmentAscNameAsc(tenant.getId())
                .stream()
                .map(this::toCatalogDto)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listCatalogForStaff() {
        Long tenantId = requireStaffTenantId();
        return catalogRepository.findByTenantIdAndActiveTrueOrderByDepartmentAscNameAsc(tenantId)
                .stream()
                .map(this::toCatalogDto)
                .toList();
    }

    @Transactional
    public Map<String, Object> bookForPatient(Tenant tenant, Patient patient, Long catalogId, LocalDate bookingDate, String notes) {
        validateBookingDate(bookingDate);
        TestCatalogItem item = catalogRepository.findByIdAndTenantIdAndActiveTrue(catalogId, tenant.getId())
                .orElseThrow(() -> notFound("Test or package not found"));

        TestBooking saved = allocateDirectWithRetry(
                tenant.getId(),
                patient.getId().toString(),
                null,
                null,
                null,
                item.getId(),
                item.getName(),
                item.getDepartment(),
                bookingDate,
                trimToNull(notes)
        );
        return enrichBookingDto(saved, Map.of(patient.getId().toString(), patient), Map.of());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listPatientBookings(Tenant tenant, Patient patient) {
        List<TestBooking> list = bookingRepository.findByTenantIdAndPatientIdOrderByBookingDateDescCreatedAtDesc(
                tenant.getId(), patient.getId().toString());
        Map<Long, String> doctorNames = resolveDoctorNames(list);
        Map<String, List<TestBooking>> dayQueues = loadTodayQueues(tenant.getId(), list);

        List<Map<String, Object>> items = list.stream()
                .map(b -> enrichBookingDto(b, Map.of(patient.getId().toString(), patient), doctorNames, dayQueues))
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("timezone", INDIA_ZONE.getId());
        out.put("paymentNote", PAYMENT_NOTE);
        out.put("bookings", items);
        return out;
    }

    @Transactional
    public Map<String, Object> cancelForPatient(Tenant tenant, Patient patient, Long bookingId) {
        TestBooking booking = bookingRepository.findByIdAndTenantIdAndPatientId(
                        bookingId, tenant.getId(), patient.getId().toString())
                .orElseThrow(() -> notFound("Test booking not found"));

        if (booking.getStatus() != BookingStatus.BOOKED) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Cannot Cancel Booking",
                    "Test bookings can only be cancelled while status is BOOKED"
            );
        }

        booking.setStatus(BookingStatus.CANCELLED);
        TestBooking saved = bookingRepository.save(booking);
        syncService.cancelLinkedOrdersForBooking(saved, null);
        return enrichBookingDto(saved, Map.of(patient.getId().toString(), patient), resolveDoctorNames(List.of(saved)));
    }

    // ── Staff Methods (strict JWT tenantId + role/department checks) ─────────

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listStaffBookings(String sourceStr, LocalDate date, String department) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();

        BookingSource source = parseSource(sourceStr);
        if (scope.doctorOnly() && source == BookingSource.DIRECT) {
            return List.of();
        }

        String deptFilter = trimToNull(department);
        if (deptFilter != null) {
            assertStaffDepartmentAllowed(scope, deptFilter);
        }

        List<TestBooking> raw = bookingRepository
                .findByTenantIdAndSourceOrderByBookingDateDescTokenNumberAscCreatedAtDesc(tenantId, source);

        List<TestBooking> filtered = raw.stream()
                .filter(b -> date == null || date.equals(b.getBookingDate()))
                .filter(b -> deptFilter == null || b.getDepartment().equalsIgnoreCase(deptFilter))
                .filter(b -> isBookingVisibleToScope(b, scope))
                .toList();

        Map<String, Patient> patients = resolvePatients(tenantId, filtered);
        Map<Long, String> doctorNames = resolveDoctorNames(filtered);
        Map<String, List<TestBooking>> dayQueues = loadTodayQueues(tenantId, filtered);

        return filtered.stream()
                .map(b -> enrichBookingDto(b, patients, doctorNames, dayQueues))
                .toList();
    }

    @Transactional
    public Map<String, Object> createWalkInBooking(String patientIdRaw, String uhidRaw, Long catalogId, LocalDate bookingDate, String notes) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (!scope.adminOrReception()) {
            throw new AccessDeniedException("Only Receptionist or Hospital Admin can create walk-in test bookings");
        }

        validateBookingDate(bookingDate);
        Patient patient = resolveTenantPatient(tenantId, patientIdRaw, uhidRaw);
        TestCatalogItem item = catalogRepository.findByIdAndTenantIdAndActiveTrue(catalogId, tenantId)
                .orElseThrow(() -> notFound("Test or package not found"));

        TestBooking saved = allocateDirectWithRetry(
                tenantId,
                patient.getId().toString(),
                null,
                null,
                null,
                item.getId(),
                item.getName(),
                item.getDepartment(),
                bookingDate,
                trimToNull(notes)
        );
        return enrichBookingDto(saved, Map.of(patient.getId().toString(), patient), Map.of());
    }

    @Transactional
    public Map<String, Object> linkPatient(Long bookingId, String patientIdRaw, String uhidRaw) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (!scope.adminOrReception()) {
            throw new AccessDeniedException("Only Receptionist or Hospital Admin can link a guest booking to a patient");
        }

        TestBooking booking = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> notFound("Test booking not found"));
        if (booking.getStatus() == BookingStatus.CANCELLED || booking.getStatus() == BookingStatus.COMPLETED) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Invalid Booking State",
                    "Cannot link a patient to a " + booking.getStatus() + " booking"
            );
        }

        Patient patient = resolveTenantPatient(tenantId, patientIdRaw, uhidRaw);
        booking.setPatientId(patient.getId().toString());
        booking.setGuestName(null);
        booking.setGuestPhone(null);
        TestBooking saved = bookingRepository.save(booking);
        return enrichBookingDto(saved, Map.of(patient.getId().toString(), patient), resolveDoctorNames(List.of(saved)));
    }

    @Transactional
    public Map<String, Object> checkInBooking(Long bookingId) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (scope.doctorOnly()) {
            throw new AccessDeniedException("Doctors have read-only access to test referrals");
        }

        TestBooking current = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> notFound("Test booking not found"));
        assertStaffDepartmentAllowed(scope, current.getDepartment());

        if (current.getPatientId() == null || current.getPatientId().isBlank()) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Patient Link Required",
                    "Guest booking must be linked to a registered patient before check-in. Search for the patient by phone/UHID or register them first."
            );
        }

        TestBooking checkedIn = checkInWithRetry(tenantId, bookingId);

        // Only DIRECT bookings create a lab/radiology order at check-in;
        // DOCTOR_REFERRAL bookings already link to the order the doctor created.
        if (checkedIn.getSource() == BookingSource.DIRECT) {
            ensureOrderLinkedForDirectCheckIn(checkedIn, scope.userId());
        }

        Map<String, Patient> patients = resolvePatients(tenantId, List.of(checkedIn));
        Map<Long, String> doctorNames = resolveDoctorNames(List.of(checkedIn));
        return enrichBookingDto(checkedIn, patients, doctorNames);
    }

    @Transactional
    public Map<String, Object> startBooking(Long bookingId) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (scope.doctorOnly()) {
            throw new AccessDeniedException("Doctors have read-only access to test referrals");
        }

        TestBooking booking = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> notFound("Test booking not found"));
        assertStaffDepartmentAllowed(scope, booking.getDepartment());

        if (booking.getStatus() != BookingStatus.CHECKED_IN) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Invalid Booking State",
                    "Booking must be CHECKED_IN before starting (current: " + booking.getStatus() + ")"
            );
        }

        booking.setStatus(BookingStatus.IN_PROGRESS);
        TestBooking saved = bookingRepository.save(booking);
        return enrichBookingDto(saved, resolvePatients(tenantId, List.of(saved)), resolveDoctorNames(List.of(saved)));
    }

    @Transactional
    public Map<String, Object> completeBooking(Long bookingId) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (scope.doctorOnly()) {
            throw new AccessDeniedException("Doctors have read-only access to test referrals");
        }

        TestBooking booking = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> notFound("Test booking not found"));
        assertStaffDepartmentAllowed(scope, booking.getDepartment());

        if (booking.getStatus() != BookingStatus.CHECKED_IN && booking.getStatus() != BookingStatus.IN_PROGRESS) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Invalid Booking State",
                    "Booking must be CHECKED_IN or IN_PROGRESS to complete (current: " + booking.getStatus() + ")"
            );
        }

        booking.setStatus(BookingStatus.COMPLETED);
        TestBooking saved = bookingRepository.save(booking);
        return enrichBookingDto(saved, resolvePatients(tenantId, List.of(saved)), resolveDoctorNames(List.of(saved)));
    }

    @Transactional
    public Map<String, Object> cancelStaffBooking(Long bookingId) {
        Long tenantId = requireStaffTenantId();
        StaffScope scope = resolveStaffScope();
        if (scope.doctorOnly()) {
            throw new AccessDeniedException("Doctors have read-only access to test referrals");
        }

        TestBooking booking = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> notFound("Test booking not found"));
        assertStaffDepartmentAllowed(scope, booking.getDepartment());

        if (booking.getStatus() == BookingStatus.COMPLETED || booking.getStatus() == BookingStatus.CANCELLED) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Invalid Booking State",
                    "Cannot cancel a booking that is already " + booking.getStatus()
            );
        }

        booking.setStatus(BookingStatus.CANCELLED);
        TestBooking saved = bookingRepository.save(booking);
        syncService.cancelLinkedOrdersForBooking(saved, scope.userId());
        return enrichBookingDto(saved, resolvePatients(tenantId, List.of(saved)), resolveDoctorNames(List.of(saved)));
    }

    // ── Token Allocation With Retry Once ────────────────────────────────────

    public TestBooking allocateDirectWithRetry(
            Long tenantId,
            String patientId,
            String guestName,
            String guestPhone,
            String bookingReference,
            Long catalogId,
            String testName,
            String department,
            LocalDate bookingDate,
            String notes
    ) {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                return allocator.createDirectBookingWithToken(
                        tenantId, patientId, guestName, guestPhone, bookingReference,
                        catalogId, testName, department, bookingDate, notes);
            } catch (DataIntegrityViolationException ex) {
                if (attempt == 1) {
                    throw new HospitalDomainException(
                            HttpStatus.CONFLICT,
                            "Token Allocation Conflict",
                            "Could not allocate a unique token due to concurrent bookings; please try again."
                    );
                }
            }
        }
        throw new IllegalStateException("Unreachable");
    }

    private TestBooking checkInWithRetry(Long tenantId, Long bookingId) {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                return allocator.checkInWithTokenAllocation(tenantId, bookingId);
            } catch (DataIntegrityViolationException ex) {
                if (attempt == 1) {
                    throw new HospitalDomainException(
                            HttpStatus.CONFLICT,
                            "Token Allocation Conflict",
                            "Could not allocate a unique check-in token due to concurrent updates; please retry."
                    );
                }
            }
        }
        throw new IllegalStateException("Unreachable");
    }

    // ── Direct Booking -> Lab / Radiology Order Linking ─────────────────────

    private void ensureOrderLinkedForDirectCheckIn(TestBooking booking, Long actorUserId) {
        if (booking.getPatientId() == null || booking.getPatientId().isBlank()) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Patient Link Required",
                    "Cannot create a diagnostic order without a linked patient."
            );
        }
        TestCatalogItem catalog = booking.getCatalogId() != null
                ? catalogRepository.findByIdAndTenantIdAndActiveTrue(booking.getCatalogId(), booking.getTenantId()).orElse(null)
                : null;

        boolean isImaging = "RADIOLOGY".equalsIgnoreCase(booking.getDepartment())
                || (catalog != null && catalog.getCategory() == TestCategory.IMAGING);

        Patient patient = resolveTenantPatient(booking.getTenantId(), booking.getPatientId(), null);
        long numericPid = PatientNumericId.fromUuidAndUhid(patient.getId(), patient.getUhid());
        long orderedBy = actorUserId != null ? actorUserId : 1L;

        if (isImaging) {
            if (booking.getRadiologyOrderId() != null) {
                return;
            }
            Modality modality = parseModality(catalog != null ? catalog.getModality() : null);
            RadiologyOrder radOrder = RadiologyOrder.builder()
                    .tenantId(booking.getTenantId())
                    .encounterId(0L)
                    .patientId(numericPid)
                    .modality(modality)
                    .studyDescription(booking.getTestName())
                    .indication("Direct patient test booking #" + booking.getId())
                    .priority(RadiologyPriority.ROUTINE)
                    .status(RadiologyOrderStatus.ORDERED)
                    .orderedBy(orderedBy)
                    .orderedAt(LocalDateTime.now())
                    .build();
            RadiologyOrder savedRad = radiologyOrderRepository.save(radOrder);
            booking.setRadiologyOrderId(savedRad.getId());
            bookingRepository.save(booking);
            return;
        }

        if (booking.getLabOrderId() != null) {
            return;
        }
        LabTestMaster testMaster = resolveOrCreateLabTestMaster(booking, catalog);
        LabOrder labOrder = LabOrder.builder()
                .tenantId(booking.getTenantId())
                .encounterId(0L)
                .patientId(numericPid)
                .test(testMaster)
                .priority(LabPriority.ROUTINE)
                .status(LabOrderStatus.ORDERED)
                .orderedBy(orderedBy)
                .specimen(testMaster.getSpecimenType() != null ? testMaster.getSpecimenType() : "Blood / Sample")
                .clinicalInfo("Direct patient test booking #" + booking.getId())
                .build();
        LabOrder savedLab = labOrderRepository.save(labOrder);
        booking.setLabOrderId(savedLab.getId());
        bookingRepository.save(booking);
    }

    private LabTestMaster resolveOrCreateLabTestMaster(TestBooking booking, TestCatalogItem catalog) {
        Long tenantId = booking.getTenantId();
        if (catalog != null && catalog.getLabTestId() != null) {
            Optional<LabTestMaster> linked = labTestMasterRepository.findByIdAndTenantId(catalog.getLabTestId(), tenantId);
            if (linked.isPresent()) {
                return linked.get();
            }
        }
        String code = "TB_" + (catalog != null ? catalog.getId() : booking.getId());
        Optional<LabTestMaster> byCode = labTestMasterRepository.findByCodeAndTenantId(code, tenantId);
        if (byCode.isPresent()) {
            return byCode.get();
        }
        LabTestMaster created = LabTestMaster.builder()
                .tenantId(tenantId)
                .name(booking.getTestName())
                .code(code)
                .category(catalog != null && catalog.getCategory() != null ? catalog.getCategory().name() : "OTHER")
                .specimenType(catalog != null && catalog.getCategory() == TestCategory.URINE ? "Urine" : "Blood / Serum")
                .price(catalog != null ? catalog.getPrice() : null)
                .tatHours(12)
                .isActive(true)
                .build();
        return labTestMasterRepository.save(created);
    }

    // ── Validation & Helpers ────────────────────────────────────────────────

    public void validateBookingDate(LocalDate bookingDate) {
        if (bookingDate == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Date", "Booking date is required");
        }
        LocalDate today = LocalDate.now(INDIA_ZONE);
        if (bookingDate.isBefore(today)) {
            throw new HospitalDomainException(
                    HttpStatus.BAD_REQUEST, "Invalid Date", "Cannot book a test for a past date");
        }
        if (bookingDate.isAfter(today.plusDays(MAX_ADVANCE_DAYS))) {
            throw new HospitalDomainException(
                    HttpStatus.BAD_REQUEST, "Invalid Date",
                    "Booking date cannot be more than " + MAX_ADVANCE_DAYS + " days ahead");
        }
    }

    private Patient resolveTenantPatient(Long tenantId, String patientIdRaw, String uhidRaw) {
        String tidStr = String.valueOf(tenantId);
        if (patientIdRaw != null && !patientIdRaw.isBlank()) {
            try {
                UUID uuid = UUID.fromString(patientIdRaw.trim());
                return patientRepository.findByIdAndTenantId(uuid, tidStr)
                        .orElseThrow(() -> notFound("Patient not found"));
            } catch (IllegalArgumentException ex) {
                throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Patient", "Invalid patient ID format");
            }
        }
        if (uhidRaw != null && !uhidRaw.isBlank()) {
            return patientRepository.findByUhidAndTenantId(uhidRaw.trim().toUpperCase(Locale.ROOT), tidStr)
                    .orElseThrow(() -> notFound("Patient not found"));
        }
        throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Patient Required", "patientId or uhid is required");
    }

    private Long requireStaffTenantId() {
        return tenantGuard.currentTenantId();
    }

    private record StaffScope(
            Long userId,
            boolean adminOrReception,
            boolean labAllowed,
            boolean radAllowed,
            boolean doctorOnly
    ) {}

    private StaffScope resolveStaffScope() {
        TenantContext ctx = TenantContext.get();
        if (ctx == null) {
            throw new AccessDeniedException("Missing authenticated user context");
        }
        Set<String> roles = new HashSet<>();
        for (String r : ctx.roles()) {
            roles.add(r.toUpperCase(Locale.ROOT));
        }
        Long userId = null;
        if (ctx.userId() != null && !ctx.userId().isBlank()) {
            try {
                userId = Long.parseLong(ctx.userId().trim());
            } catch (NumberFormatException ignored) {
            }
        }
        boolean adminOrRec = roles.stream().anyMatch(ADMIN_OR_RECEPTION::contains);
        boolean lab = adminOrRec || roles.stream().anyMatch(LAB_ROLES::contains);
        boolean rad = adminOrRec || roles.stream().anyMatch(RAD_ROLES::contains);
        boolean doc = !lab && !rad && roles.stream().anyMatch(DOCTOR_ROLES::contains);
        return new StaffScope(userId, adminOrRec, lab, rad, doc);
    }

    private boolean isBookingVisibleToScope(TestBooking b, StaffScope scope) {
        if (scope.adminOrReception()) return true;
        if (scope.doctorOnly()) {
            return b.getSource() == BookingSource.DOCTOR_REFERRAL
                    && scope.userId() != null
                    && Objects.equals(scope.userId(), b.getReferredByDoctorId());
        }
        boolean isImagingDept = "RADIOLOGY".equalsIgnoreCase(b.getDepartment());
        return isImagingDept ? scope.radAllowed() : scope.labAllowed();
    }

    private void assertStaffDepartmentAllowed(StaffScope scope, String department) {
        if (scope.adminOrReception()) return;
        boolean isImaging = "RADIOLOGY".equalsIgnoreCase(department);
        if (isImaging && !scope.radAllowed()) {
            throw new AccessDeniedException("Not authorized for imaging test appointments");
        }
        if (!isImaging && !scope.labAllowed()) {
            throw new AccessDeniedException("Not authorized for laboratory test appointments");
        }
    }

    private BookingSource parseSource(String sourceStr) {
        if (sourceStr == null || sourceStr.isBlank()) {
            return BookingSource.DIRECT;
        }
        try {
            return BookingSource.valueOf(sourceStr.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Source", "source must be DIRECT or DOCTOR_REFERRAL");
        }
    }

    private Modality parseModality(String raw) {
        if (raw == null || raw.isBlank()) return Modality.X_RAY;
        try {
            return Modality.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            return Modality.X_RAY;
        }
    }

    private Map<String, Object> toCatalogDto(TestCatalogItem item) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", item.getId());
        out.put("name", item.getName());
        out.put("category", item.getCategory().name());
        out.put("department", item.getDepartment());
        out.put("price", item.getPrice());
        out.put("preparationInstructions", item.getPreparationInstructions());
        out.put("modality", item.getModality());
        out.put("paymentNote", PAYMENT_NOTE);
        return out;
    }

    private Map<String, Object> enrichBookingDto(
            TestBooking b,
            Map<String, Patient> patients,
            Map<Long, String> doctorNames
    ) {
        return enrichBookingDto(b, patients, doctorNames, loadTodayQueues(b.getTenantId(), List.of(b)));
    }

    private Map<String, Object> enrichBookingDto(
            TestBooking b,
            Map<String, Patient> patients,
            Map<Long, String> doctorNames,
            Map<String, List<TestBooking>> dayQueues
    ) {
        Patient pt = b.getPatientId() != null ? patients.get(b.getPatientId()) : null;
        boolean isGuest = b.getPatientId() == null || b.getPatientId().isBlank();
        String patientName = pt != null
                ? (nz(pt.getFirstName()) + " " + nz(pt.getLastName())).trim()
                : (isGuest ? trimToNull(b.getGuestName()) : null);
        String docName = b.getReferredByDoctorId() != null ? doctorNames.get(b.getReferredByDoctorId()) : null;

        Integer aheadCount = null;
        Integer nowServingToken = null;
        LocalDate today = LocalDate.now(INDIA_ZONE);
        if (today.equals(b.getBookingDate())
                && b.getTokenNumber() != null
                && b.getStatus() != BookingStatus.CANCELLED
                && b.getStatus() != BookingStatus.COMPLETED) {
            List<TestBooking> queue = dayQueues.getOrDefault(b.getDepartment().toUpperCase(Locale.ROOT), List.of());
            nowServingToken = queue.stream()
                    .filter(q -> q.getStatus() == BookingStatus.IN_PROGRESS)
                    .map(TestBooking::getTokenNumber)
                    .findFirst()
                    .orElse(null);
            int ahead = 0;
            for (TestBooking q : queue) {
                if (q.getTokenNumber() < b.getTokenNumber()
                        && (q.getStatus() == BookingStatus.BOOKED || q.getStatus() == BookingStatus.CHECKED_IN)) {
                    ahead++;
                }
            }
            aheadCount = ahead;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", b.getId());
        out.put("bookingReference", b.getBookingReference());
        out.put("isGuest", isGuest);
        out.put("guestName", isGuest ? trimToNull(b.getGuestName()) : null);
        out.put("guestPhone", isGuest ? trimToNull(b.getGuestPhone()) : null);
        out.put("patientId", b.getPatientId());
        out.put("patientName", patientName);
        out.put("patientUhid", pt != null ? pt.getUhid() : null);
        out.put("catalogId", b.getCatalogId());
        out.put("testName", b.getTestName());
        out.put("department", b.getDepartment());
        out.put("bookingDate", b.getBookingDate());
        out.put("source", b.getSource().name());
        out.put("referredByDoctorId", b.getReferredByDoctorId());
        out.put("referredByDoctorName", docName);
        out.put("referralNote", b.getSource() == BookingSource.DOCTOR_REFERRAL && docName != null
                ? "Referred by " + (docName.startsWith("Dr") ? docName : "Dr " + docName)
                : (b.getSource() == BookingSource.DOCTOR_REFERRAL ? "Referred by Doctor" : null));
        out.put("encounterId", b.getEncounterId());
        out.put("labOrderId", b.getLabOrderId());
        out.put("radiologyOrderId", b.getRadiologyOrderId());
        out.put("tokenNumber", b.getTokenNumber());
        out.put("formattedToken", b.getTokenNumber() != null ? String.format("%02d", b.getTokenNumber()) : null);
        out.put("status", b.getStatus().name());
        out.put("aheadCount", aheadCount);
        out.put("nowServingToken", nowServingToken);
        out.put("nowServingFormatted", nowServingToken != null ? String.format("%02d", nowServingToken) : null);
        out.put("notes", b.getNotes());
        out.put("paymentNote", PAYMENT_NOTE);
        out.put("createdAt", b.getCreatedAt());
        return out;
    }

    private Map<String, List<TestBooking>> loadTodayQueues(Long tenantId, List<TestBooking> bookings) {
        LocalDate today = LocalDate.now(INDIA_ZONE);
        Map<String, List<TestBooking>> out = new HashMap<>();
        for (TestBooking b : bookings) {
            if (!today.equals(b.getBookingDate())) continue;
            String key = b.getDepartment().toUpperCase(Locale.ROOT);
            out.computeIfAbsent(key, k -> bookingRepository.findDayTokenQueue(tenantId, k, today));
        }
        return out;
    }

    private Map<String, Patient> resolvePatients(Long tenantId, List<TestBooking> bookings) {
        if (bookings.isEmpty()) return Map.of();
        List<UUID> uuids = new ArrayList<>();
        for (TestBooking b : bookings) {
            if (b.getPatientId() == null || b.getPatientId().isBlank()) continue;
            try {
                uuids.add(UUID.fromString(b.getPatientId()));
            } catch (Exception ignored) {
            }
        }
        Map<String, Patient> map = new HashMap<>();
        if (!uuids.isEmpty()) {
            String tidStr = String.valueOf(tenantId);
            for (Patient p : patientRepository.findAllById(uuids)) {
                if (tidStr.equals(p.getTenantId())) {
                    map.put(p.getId().toString(), p);
                }
            }
        }
        return map;
    }

    private Map<Long, String> resolveDoctorNames(List<TestBooking> bookings) {
        Set<Long> ids = new HashSet<>();
        for (TestBooking b : bookings) {
            if (b.getReferredByDoctorId() != null) {
                ids.add(b.getReferredByDoctorId());
            }
        }
        if (ids.isEmpty()) return Map.of();
        Map<Long, String> map = new HashMap<>();
        for (User u : userRepository.findAllById(ids)) {
            map.put(u.getId(), u.getFullName());
        }
        return map;
    }

    private static String trimToNull(String s) {
        if (s == null) return null;
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }

    private static String nz(String s) {
        return s == null ? "" : s.trim();
    }

    private static HospitalDomainException notFound(String msg) {
        return new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", msg);
    }
}
