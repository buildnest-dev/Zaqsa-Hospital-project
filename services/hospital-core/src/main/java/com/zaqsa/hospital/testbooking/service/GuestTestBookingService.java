package com.zaqsa.hospital.testbooking.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.patientportal.entity.PatientOtp;
import com.zaqsa.hospital.patientportal.repository.PatientOtpRepository;
import com.zaqsa.hospital.patientportal.service.OtpRateLimitConfig;
import com.zaqsa.hospital.patientportal.service.OtpSender;
import com.zaqsa.hospital.patientportal.service.PatientAuthService;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.ClientIpResolver;
import com.zaqsa.hospital.testbooking.entity.TestBooking;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingStatus;
import com.zaqsa.hospital.testbooking.entity.TestCatalogItem;
import com.zaqsa.hospital.testbooking.repository.TestBookingRepository;
import com.zaqsa.hospital.testbooking.repository.TestCatalogRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * Public unauthenticated diagnostic test / health checkup booking & tracking service.
 * Resolves the hospital strictly from the URL slug, enforces OTP + rate-limit protections,
 * limits each phone to 3 active future bookings, and never leaks patient PII.
 */
@Service
public class GuestTestBookingService {

    private static final String GENERIC_OTP_RESPONSE = "If the details match, an OTP has been sent";
    private static final String GENERIC_TRACK_NOT_FOUND = "Booking not found";
    private static final String GUEST_OTP_PREFIX = "GUEST:";
    private static final long OTP_TTL_SECONDS = 300L;
    private static final int MAX_WRONG_ATTEMPTS = 3;
    private static final int MAX_ACTIVE_FUTURE_BOOKINGS_PER_PHONE = 3;
    private static final String REF_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private static final List<BookingStatus> ACTIVE_BOOKING_STATUSES = List.of(
            BookingStatus.BOOKED,
            BookingStatus.CHECKED_IN,
            BookingStatus.IN_PROGRESS
    );

    private final TenantRepository tenantRepository;
    private final TestCatalogRepository catalogRepository;
    private final TestBookingRepository bookingRepository;
    private final TestBookingService testBookingService;
    private final PatientRepository patientRepository;
    private final PatientOtpRepository otpRepository;
    private final PasswordEncoder passwordEncoder;
    private final OtpSender otpSender;
    private final ClientIpResolver clientIpResolver;
    private final OtpRateLimitConfig rateLimitConfig;
    private final SecureRandom secureRandom = new SecureRandom();

    private final Map<String, Instant> resendCooldowns = new ConcurrentHashMap<>();
    private final Map<String, Deque<Instant>> ipBuckets = new ConcurrentHashMap<>();
    private final Map<String, Deque<Instant>> phoneBuckets = new ConcurrentHashMap<>();

    // DEMO ONLY — turn off OTP_DEMO_FIXED_CODE and OTP_DEMO_TENANT_IDS for real hospitals.
    private final String demoFixedCode;
    private final Set<Long> demoTenantIds;

    @Autowired
    public GuestTestBookingService(
            TenantRepository tenantRepository,
            TestCatalogRepository catalogRepository,
            TestBookingRepository bookingRepository,
            TestBookingService testBookingService,
            PatientRepository patientRepository,
            PatientOtpRepository otpRepository,
            PasswordEncoder passwordEncoder,
            OtpSender otpSender,
            ClientIpResolver clientIpResolver,
            OtpRateLimitConfig rateLimitConfig,
            @Value("${patient-portal.otp.demo-fixed-code:}") String demoFixedCode,
            @Value("${patient-portal.otp.demo-tenant-ids:}") String demoTenantIdsRaw) {
        this.tenantRepository = tenantRepository;
        this.catalogRepository = catalogRepository;
        this.bookingRepository = bookingRepository;
        this.testBookingService = testBookingService;
        this.patientRepository = patientRepository;
        this.otpRepository = otpRepository;
        this.passwordEncoder = passwordEncoder;
        this.otpSender = otpSender;
        this.clientIpResolver = clientIpResolver;
        this.rateLimitConfig = rateLimitConfig;
        this.demoFixedCode = demoFixedCode == null ? "" : demoFixedCode.trim();
        this.demoTenantIds = parseTenantIds(demoTenantIdsRaw);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getPublicCatalog(String slug) {
        Tenant tenant = resolveActiveTenant(slug);
        List<Map<String, Object>> catalog = catalogRepository
                .findByTenantIdAndActiveTrueOrderByDepartmentAscNameAsc(tenant.getId())
                .stream()
                .map(item -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", item.getId());
                    m.put("name", item.getName());
                    m.put("category", item.getCategory().name());
                    m.put("department", item.getDepartment());
                    m.put("price", item.getPrice());
                    m.put("preparationInstructions", item.getPreparationInstructions());
                    m.put("modality", item.getModality());
                    return m;
                })
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("hospitalSlug", tenant.getSlug());
        out.put("hospitalName", tenant.getName());
        out.put("timezone", TestBookingService.INDIA_ZONE.getId());
        out.put("paymentNote", TestBookingService.PAYMENT_NOTE);
        out.put("catalog", catalog);
        return out;
    }

    @Transactional
    public Map<String, Object> requestGuestOtp(
            String slug, String nameRaw, String phoneRaw, String websiteHp, HttpServletRequest req) {
        rejectIfHoneypotTripped(websiteHp);
        Tenant tenant = resolveActiveTenant(slug);

        String ip = clientIpResolver.resolve(req);
        String phoneLast10 = PatientAuthService.last10Digits(phoneRaw);
        String name = trimToNull(nameRaw);
        Instant now = Instant.now();

        if (rateLimitConfig.isIpLimitEnabled()
                && !rateLimitConfig.allowWindow(ipBuckets, ip, rateLimitConfig.maxPerIp(), now)) {
            throw tooManyRequests("Too many OTP requests. Please try again later.");
        }
        if (name == null || phoneLast10.length() != 10) {
            return Map.of("message", GENERIC_OTP_RESPONSE);
        }

        String phoneKey = tenant.getId() + ":" + phoneLast10;
        Instant lastSent = resendCooldowns.get(phoneKey);
        if (lastSent != null && now.isBefore(lastSent.plusSeconds(rateLimitConfig.resendCooldownSeconds()))) {
            throw tooManyRequests("Please wait " + rateLimitConfig.resendCooldownSeconds() + " seconds before requesting another OTP.");
        }
        if (!rateLimitConfig.allowWindow(phoneBuckets, phoneKey, rateLimitConfig.maxPerPhone(), now)) {
            throw tooManyRequests("Too many OTP requests. Please try again later.");
        }
        resendCooldowns.put(phoneKey, now);

        String otpSubject = GUEST_OTP_PREFIX + phoneLast10;
        List<PatientOtp> activeOtps = otpRepository.findByTenantIdAndPatientIdAndUsedFalse(tenant.getId(), otpSubject);
        if (!activeOtps.isEmpty()) {
            for (PatientOtp existing : activeOtps) {
                existing.setUsed(true);
            }
            otpRepository.saveAll(activeOtps);
        }

        String otp = String.format("%06d", 100_000 + secureRandom.nextInt(900_000));
        PatientOtp entity = PatientOtp.builder()
                .tenantId(tenant.getId())
                .patientId(otpSubject)
                .otpHash(passwordEncoder.encode(otp))
                .expiresAt(now.plusSeconds(OTP_TTL_SECONDS))
                .attempts(0)
                .used(false)
                .createdAt(now)
                .build();
        otpRepository.save(entity);

        otpSender.sendOtp(tenant.getId(), tenant.getSlug(), "GUEST", PatientAuthService.maskPhone(phoneLast10), otp);
        return Map.of("message", GENERIC_OTP_RESPONSE);
    }

    @Transactional(noRollbackFor = HospitalDomainException.class)
    public Map<String, Object> bookAsGuest(
            String slug,
            String nameRaw,
            String phoneRaw,
            String otpRaw,
            Long catalogId,
            LocalDate bookingDate,
            String uhidRaw,
            String notesRaw,
            String websiteHp) {
        rejectIfHoneypotTripped(websiteHp);
        Tenant tenant = resolveActiveTenant(slug);

        String name = trimToNull(nameRaw);
        String phoneLast10 = PatientAuthService.last10Digits(phoneRaw);
        String otp = otpRaw == null ? "" : otpRaw.trim();
        if (name == null || name.length() > 150) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Name", "Name is required (max 150 characters)");
        }
        if (phoneLast10.length() != 10) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Phone", "A valid 10-digit phone number is required");
        }
        if (catalogId == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Test", "catalogId is required");
        }

        testBookingService.validateBookingDate(bookingDate);
        TestCatalogItem item = catalogRepository.findByIdAndTenantIdAndActiveTrue(catalogId, tenant.getId())
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Test or package not found"));

        verifyGuestOtp(tenant.getId(), phoneLast10, otp);

        LocalDate todayIst = LocalDate.now(TestBookingService.INDIA_ZONE);
        long activeCount = countActiveFutureBookingsForPhone(tenant.getId(), phoneLast10, todayIst);
        if (activeCount >= MAX_ACTIVE_FUTURE_BOOKINGS_PER_PHONE) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Booking Limit Reached",
                    "Maximum " + MAX_ACTIVE_FUTURE_BOOKINGS_PER_PHONE + " active future bookings allowed per phone number."
            );
        }

        // Link to existing patient ONLY if UHID AND last 10 phone digits both match in this tenant.
        // Never leak whether a UHID exists when the phone differs.
        String linkedPatientId = null;
        String storedGuestName = name;
        String storedGuestPhone = phoneLast10;

        String uhid = trimToNull(uhidRaw);
        if (uhid != null) {
            Optional<Patient> matched = patientRepository
                    .findByUhidAndTenantId(uhid.toUpperCase(Locale.ROOT), String.valueOf(tenant.getId()))
                    .filter(p -> p.getStatus() != Patient.PatientStatus.MERGED && p.getStatus() != Patient.PatientStatus.DECEASED)
                    .filter(p -> phoneLast10.equals(PatientAuthService.last10Digits(p.getPhone())));
            if (matched.isPresent()) {
                linkedPatientId = matched.get().getId().toString();
                storedGuestName = null;
                storedGuestPhone = null;
            }
        }

        String bookingRef = generateUniqueBookingReference(tenant.getId());
        TestBooking saved = testBookingService.allocateDirectWithRetry(
                tenant.getId(),
                linkedPatientId,
                storedGuestName,
                storedGuestPhone,
                bookingRef,
                item.getId(),
                item.getName(),
                item.getDepartment(),
                bookingDate,
                trimToNull(notesRaw)
        );

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", saved.getId());
        out.put("bookingReference", saved.getBookingReference());
        out.put("tokenNumber", saved.getTokenNumber());
        out.put("formattedToken", String.format("%02d", saved.getTokenNumber()));
        out.put("testName", saved.getTestName());
        out.put("department", saved.getDepartment());
        out.put("category", item.getCategory().name());
        out.put("price", item.getPrice());
        out.put("preparationInstructions", item.getPreparationInstructions());
        out.put("bookingDate", saved.getBookingDate());
        out.put("status", saved.getStatus().name());
        out.put("linkedToPatient", linkedPatientId != null);
        out.put("paymentNote", TestBookingService.PAYMENT_NOTE);
        out.put("hospitalSlug", tenant.getSlug());
        out.put("hospitalName", tenant.getName());
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> trackGuestBooking(
            String slug, String refRaw, Integer tokenNumber, String phoneRaw, LocalDate bookingDate) {
        Tenant tenant = resolveActiveTenant(slug);
        String phoneLast10 = PatientAuthService.last10Digits(phoneRaw);
        String ref = trimToNull(refRaw);

        if (phoneLast10.length() != 10 || (ref == null && tokenNumber == null)) {
            throw trackNotFound();
        }

        Optional<TestBooking> matchOpt;
        if (ref != null) {
            matchOpt = bookingRepository.findByTenantIdAndBookingReferenceIgnoreCase(tenant.getId(), ref)
                    .filter(b -> matchesPhone(tenant.getId(), b, phoneLast10));
        } else {
            LocalDate todayIst = LocalDate.now(TestBookingService.INDIA_ZONE);
            List<TestBooking> candidates = bookingRepository
                    .findByTenantIdAndTokenNumberOrderByBookingDateDescCreatedAtDesc(tenant.getId(), tokenNumber)
                    .stream()
                    .filter(b -> bookingDate == null || bookingDate.equals(b.getBookingDate()))
                    .filter(b -> matchesPhone(tenant.getId(), b, phoneLast10))
                    .toList();
            matchOpt = candidates.stream()
                    .filter(b -> !b.getBookingDate().isBefore(todayIst) && b.getStatus() != BookingStatus.CANCELLED)
                    .findFirst()
                    .or(() -> candidates.stream().findFirst());
        }

        TestBooking booking = matchOpt.orElseThrow(this::trackNotFound);

        String prep = booking.getCatalogId() != null
                ? catalogRepository.findByIdAndTenantIdAndActiveTrue(booking.getCatalogId(), tenant.getId())
                        .map(TestCatalogItem::getPreparationInstructions)
                        .orElse(null)
                : null;

        Integer aheadCount = null;
        Integer nowServingToken = null;
        LocalDate todayIst = LocalDate.now(TestBookingService.INDIA_ZONE);
        if (todayIst.equals(booking.getBookingDate())
                && booking.getTokenNumber() != null
                && booking.getStatus() != BookingStatus.CANCELLED
                && booking.getStatus() != BookingStatus.COMPLETED) {
            List<TestBooking> queue = bookingRepository.findDayTokenQueue(
                    tenant.getId(), booking.getDepartment(), todayIst);
            nowServingToken = queue.stream()
                    .filter(q -> q.getStatus() == BookingStatus.IN_PROGRESS)
                    .map(TestBooking::getTokenNumber)
                    .findFirst()
                    .orElse(null);
            int ahead = 0;
            for (TestBooking q : queue) {
                if (q.getTokenNumber() < booking.getTokenNumber()
                        && (q.getStatus() == BookingStatus.BOOKED || q.getStatus() == BookingStatus.CHECKED_IN)) {
                    ahead++;
                }
            }
            aheadCount = ahead;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("bookingReference", booking.getBookingReference());
        out.put("status", booking.getStatus().name());
        out.put("testName", booking.getTestName());
        out.put("department", booking.getDepartment());
        out.put("bookingDate", booking.getBookingDate());
        out.put("tokenNumber", booking.getTokenNumber());
        out.put("formattedToken", booking.getTokenNumber() != null ? String.format("%02d", booking.getTokenNumber()) : null);
        out.put("aheadCount", aheadCount);
        out.put("nowServingToken", nowServingToken);
        out.put("nowServingFormatted", nowServingToken != null ? String.format("%02d", nowServingToken) : null);
        out.put("preparationInstructions", prep);
        out.put("paymentNote", TestBookingService.PAYMENT_NOTE);
        return out;
    }

    private void verifyGuestOtp(Long tenantId, String phoneLast10, String otp) {
        if (!otp.matches("\\d{6}")) {
            throw invalidOtp();
        }
        String otpSubject = GUEST_OTP_PREFIX + phoneLast10;
        Optional<PatientOtp> latestOpt = otpRepository
                .findTopByTenantIdAndPatientIdOrderByCreatedAtDescIdDesc(tenantId, otpSubject);

        boolean demoAllowed = !demoFixedCode.isEmpty() && demoTenantIds.contains(tenantId);
        if (latestOpt.isEmpty()) {
            if (demoAllowed && demoFixedCode.equals(otp)) {
                return;
            }
            throw invalidOtp();
        }

        PatientOtp otpEntity = latestOpt.get();
        if (otpEntity.getAttempts() >= MAX_WRONG_ATTEMPTS) {
            throw new HospitalDomainException(
                    HttpStatus.LOCKED,
                    "OTP Locked",
                    "Too many failed attempts. Please request a new OTP."
            );
        }
        if (otpEntity.isUsed()) {
            throw new HospitalDomainException(
                    HttpStatus.UNAUTHORIZED,
                    "OTP Used",
                    "This OTP has already been used. Please request a new OTP."
            );
        }
        if (Instant.now().isAfter(otpEntity.getExpiresAt())) {
            throw new HospitalDomainException(
                    HttpStatus.UNAUTHORIZED,
                    "OTP Expired",
                    "This OTP has expired. Please request a new OTP."
            );
        }

        boolean matchesReal = passwordEncoder.matches(otp, otpEntity.getOtpHash());
        boolean matchesDemo = demoAllowed && demoFixedCode.equals(otp);
        if (!matchesReal && !matchesDemo) {
            int nextAttempts = otpEntity.getAttempts() + 1;
            otpEntity.setAttempts(nextAttempts);
            otpRepository.save(otpEntity);
            if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
                throw new HospitalDomainException(
                        HttpStatus.LOCKED,
                        "OTP Locked",
                        "Too many failed attempts. OTP is now locked. Please request a new OTP."
                );
            }
            throw invalidOtp();
        }

        otpEntity.setUsed(true);
        otpRepository.save(otpEntity);
    }

    private long countActiveFutureBookingsForPhone(Long tenantId, String phoneLast10, LocalDate todayIst) {
        List<TestBooking> active = bookingRepository.findActiveFutureBookings(tenantId, todayIst, ACTIVE_BOOKING_STATUSES);
        if (active.isEmpty()) {
            return 0L;
        }
        Map<String, String> patientPhones = resolvePatientLast10Map(tenantId, active);
        long count = 0L;
        for (TestBooking b : active) {
            if (b.getGuestPhone() != null && phoneLast10.equals(PatientAuthService.last10Digits(b.getGuestPhone()))) {
                count++;
            } else if (b.getPatientId() != null && phoneLast10.equals(patientPhones.get(b.getPatientId()))) {
                count++;
            }
        }
        return count;
    }

    private boolean matchesPhone(Long tenantId, TestBooking booking, String phoneLast10) {
        if (booking.getGuestPhone() != null && phoneLast10.equals(PatientAuthService.last10Digits(booking.getGuestPhone()))) {
            return true;
        }
        if (booking.getPatientId() != null && !booking.getPatientId().isBlank()) {
            try {
                UUID pid = UUID.fromString(booking.getPatientId());
                return patientRepository.findByIdAndTenantId(pid, String.valueOf(tenantId))
                        .map(p -> phoneLast10.equals(PatientAuthService.last10Digits(p.getPhone())))
                        .orElse(false);
            } catch (IllegalArgumentException ignored) {
                return false;
            }
        }
        return false;
    }

    private Map<String, String> resolvePatientLast10Map(Long tenantId, List<TestBooking> bookings) {
        List<UUID> uuids = new ArrayList<>();
        for (TestBooking b : bookings) {
            if (b.getPatientId() == null || b.getPatientId().isBlank()) continue;
            try {
                uuids.add(UUID.fromString(b.getPatientId()));
            } catch (IllegalArgumentException ignored) {
            }
        }
        if (uuids.isEmpty()) return Map.of();
        String tidStr = String.valueOf(tenantId);
        Map<String, String> out = new HashMap<>();
        for (Patient p : patientRepository.findAllById(uuids)) {
            if (tidStr.equals(p.getTenantId())) {
                out.put(p.getId().toString(), PatientAuthService.last10Digits(p.getPhone()));
            }
        }
        return out;
    }

    private String generateUniqueBookingReference(Long tenantId) {
        for (int i = 0; i < 8; i++) {
            StringBuilder sb = new StringBuilder("TB-");
            for (int c = 0; c < 6; c++) {
                sb.append(REF_CHARS.charAt(secureRandom.nextInt(REF_CHARS.length())));
            }
            String ref = sb.toString();
            if (!bookingRepository.existsByTenantIdAndBookingReference(tenantId, ref)) {
                return ref;
            }
        }
        return "TB-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase(Locale.ROOT);
    }

    private Tenant resolveActiveTenant(String slug) {
        if (slug == null || slug.isBlank()) {
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found");
        }
        Tenant tenant = tenantRepository.findBySlugIgnoreCaseAndDeletedAtIsNull(slug.trim())
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found"));
        if (tenant.getStatus() != Tenant.TenantStatus.ACTIVE) {
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found");
        }
        return tenant;
    }

    private void rejectIfHoneypotTripped(String websiteHp) {
        if (websiteHp != null && !websiteHp.isBlank()) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Invalid submission");
        }
    }

    private Set<Long> parseTenantIds(String raw) {
        if (raw == null || raw.isBlank()) return Set.of();
        return Arrays.stream(raw.split(","))
                .map(String::trim)
                .filter(s -> s.matches("\\d+"))
                .map(Long::parseLong)
                .collect(Collectors.toUnmodifiableSet());
    }

    private HospitalDomainException invalidOtp() {
        return new HospitalDomainException(HttpStatus.UNAUTHORIZED, "Invalid OTP", "Invalid verification details or OTP");
    }

    private HospitalDomainException trackNotFound() {
        return new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", GENERIC_TRACK_NOT_FOUND);
    }

    private HospitalDomainException tooManyRequests(String msg) {
        return new HospitalDomainException(HttpStatus.TOO_MANY_REQUESTS, "Too Many Requests", msg);
    }

    private String trimToNull(String s) {
        if (s == null) return null;
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }
}
