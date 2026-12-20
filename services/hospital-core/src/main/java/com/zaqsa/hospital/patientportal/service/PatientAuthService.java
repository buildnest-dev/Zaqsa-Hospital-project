package com.zaqsa.hospital.patientportal.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.auth.service.JwtService;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.patientportal.entity.PatientAccessLog;
import com.zaqsa.hospital.patientportal.entity.PatientOtp;
import com.zaqsa.hospital.patientportal.repository.PatientAccessLogRepository;
import com.zaqsa.hospital.patientportal.repository.PatientOtpRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.ClientIpResolver;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

@Slf4j
@Service
public class PatientAuthService {

    private static final String GENERIC_OTP_RESPONSE = "If the details match, an OTP has been sent";
    private static final long OTP_TTL_SECONDS = 300L;
    private static final int MAX_WRONG_ATTEMPTS = 3;

    private final TenantRepository tenantRepository;
    private final PatientRepository patientRepository;
    private final PatientOtpRepository otpRepository;
    private final PatientAccessLogRepository accessLogRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final OtpSender otpSender;
    private final ClientIpResolver clientIpResolver;
    private final OtpRateLimitConfig rateLimitConfig;
    private final SecureRandom secureRandom = new SecureRandom();

    private final Map<String, Instant> resendCooldowns = new ConcurrentHashMap<>();
    private final Map<String, Deque<Instant>> ipBuckets = new ConcurrentHashMap<>();
    private final Map<String, Deque<Instant>> uhidBuckets = new ConcurrentHashMap<>();

    // DEMO ONLY — turn off OTP_DEMO_FIXED_CODE and OTP_DEMO_TENANT_IDS for real hospitals.
    private final String demoFixedCode;
    private final Set<Long> demoTenantIds;

    public PatientAuthService(
            TenantRepository tenantRepository,
            PatientRepository patientRepository,
            PatientOtpRepository otpRepository,
            PatientAccessLogRepository accessLogRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            OtpSender otpSender,
            String demoFixedCode,
            String demoTenantIdsRaw) {
        this(tenantRepository, patientRepository, otpRepository, accessLogRepository, passwordEncoder,
                jwtService, otpSender, new ClientIpResolver(false), new OtpRateLimitConfig(),
                demoFixedCode, demoTenantIdsRaw);
    }

    @Autowired
    public PatientAuthService(
            TenantRepository tenantRepository,
            PatientRepository patientRepository,
            PatientOtpRepository otpRepository,
            PatientAccessLogRepository accessLogRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            OtpSender otpSender,
            ClientIpResolver clientIpResolver,
            OtpRateLimitConfig rateLimitConfig,
            @Value("${patient-portal.otp.demo-fixed-code:}") String demoFixedCode,
            @Value("${patient-portal.otp.demo-tenant-ids:}") String demoTenantIdsRaw) {
        this.tenantRepository = tenantRepository;
        this.patientRepository = patientRepository;
        this.otpRepository = otpRepository;
        this.accessLogRepository = accessLogRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.otpSender = otpSender;
        this.clientIpResolver = clientIpResolver;
        this.rateLimitConfig = rateLimitConfig;
        this.demoFixedCode = demoFixedCode == null ? "" : demoFixedCode.trim();
        this.demoTenantIds = parseTenantIds(demoTenantIdsRaw);
    }

    @Transactional
    public Map<String, Object> requestOtp(String slug, String uhidRaw, String phoneRaw, HttpServletRequest req) {
        Tenant tenant = resolveActiveTenant(slug);
        String uhid = normalizeUhid(uhidRaw);
        String phoneLast10 = last10Digits(phoneRaw);

        if (uhid.isEmpty() || phoneLast10.length() != 10) {
            return Map.of("message", GENERIC_OTP_RESPONSE);
        }

        String ip = extractClientIp(req);
        String uhidKey = tenant.getId() + ":" + uhid;
        Instant now = Instant.now();

        enforceRateLimitsAndCooldown(ip, uhidKey, now);

        Optional<Patient> matchedOpt = patientRepository
                .findByUhidAndTenantId(uhid, String.valueOf(tenant.getId()))
                .filter(p -> p.getStatus() != Patient.PatientStatus.MERGED && p.getStatus() != Patient.PatientStatus.DECEASED)
                .filter(p -> phoneLast10.equals(last10Digits(p.getPhone())));

        if (matchedOpt.isPresent()) {
            Patient patient = matchedOpt.get();
            List<PatientOtp> activeOtps = otpRepository.findByTenantIdAndPatientIdAndUsedFalse(
                    tenant.getId(), patient.getId().toString());
            if (!activeOtps.isEmpty()) {
                for (PatientOtp existing : activeOtps) {
                    existing.setUsed(true);
                }
                otpRepository.saveAll(activeOtps);
            }

            String otp = String.format("%06d", 100_000 + secureRandom.nextInt(900_000));
            PatientOtp entity = PatientOtp.builder()
                    .tenantId(tenant.getId())
                    .patientId(patient.getId().toString())
                    .otpHash(passwordEncoder.encode(otp))
                    .expiresAt(now.plusSeconds(OTP_TTL_SECONDS))
                    .attempts(0)
                    .used(false)
                    .createdAt(now)
                    .build();
            otpRepository.save(entity);

            otpSender.sendOtp(tenant.getId(), tenant.getSlug(), patient.getUhid(), maskPhone(patient.getPhone()), otp);
        }

        return Map.of("message", GENERIC_OTP_RESPONSE);
    }

    @Transactional(noRollbackFor = HospitalDomainException.class)
    public Map<String, Object> verifyOtp(String slug, String uhidRaw, String phoneRaw, String otpRaw, HttpServletRequest req) {
        Tenant tenant = resolveActiveTenant(slug);
        String uhid = normalizeUhid(uhidRaw);
        String phoneLast10 = last10Digits(phoneRaw);
        String otp = otpRaw == null ? "" : otpRaw.trim();

        if (uhid.isEmpty() || phoneLast10.length() != 10 || !otp.matches("^\\d{6}$")) {
            throw invalidCredentials();
        }

        Patient patient = patientRepository
                .findByUhidAndTenantId(uhid, String.valueOf(tenant.getId()))
                .filter(p -> p.getStatus() != Patient.PatientStatus.MERGED && p.getStatus() != Patient.PatientStatus.DECEASED)
                .filter(p -> phoneLast10.equals(last10Digits(p.getPhone())))
                .orElseThrow(this::invalidCredentials);

        PatientOtp record = otpRepository
                .findTopByTenantIdAndPatientIdOrderByCreatedAtDescIdDesc(tenant.getId(), patient.getId().toString())
                .orElseThrow(this::invalidCredentials);

        if (record.isUsed()) {
            throw new HospitalDomainException(
                    HttpStatus.UNAUTHORIZED,
                    "OTP Used",
                    "This OTP has already been used. Please request a new OTP."
            );
        }

        Instant now = Instant.now();
        if (record.getExpiresAt().isBefore(now)) {
            throw new HospitalDomainException(
                    HttpStatus.UNAUTHORIZED,
                    "OTP Expired",
                    "This OTP has expired. Please request a new OTP."
            );
        }

        if (record.getAttempts() >= MAX_WRONG_ATTEMPTS) {
            throw new HospitalDomainException(
                    HttpStatus.LOCKED,
                    "OTP Locked",
                    "Too many failed attempts. Please request a new OTP."
            );
        }

        boolean matched = passwordEncoder.matches(otp, record.getOtpHash())
                || isDemoFixedCodeMatch(tenant.getId(), otp);

        if (!matched) {
            int nextAttempts = record.getAttempts() + 1;
            record.setAttempts(nextAttempts);
            otpRepository.save(record);
            if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
                throw new HospitalDomainException(
                        HttpStatus.LOCKED,
                        "OTP Locked",
                        "Too many failed attempts. OTP is now locked. Please request a new OTP."
                );
            }
            throw invalidCredentials();
        }

        record.setUsed(true);
        otpRepository.save(record);

        accessLogRepository.save(PatientAccessLog.builder()
                .tenantId(tenant.getId())
                .patientId(patient.getId().toString())
                .action("LOGIN")
                .ip(extractClientIp(req))
                .createdAt(now)
                .build());

        String token = jwtService.generatePatientAccessToken(tenant.getId(), patient.getId(), patient.getUhid());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("accessToken", token);
        out.put("expiresInSeconds", 3600);
        out.put("role", "PATIENT");
        out.put("hospitalSlug", tenant.getSlug());
        out.put("hospitalName", tenant.getName());
        out.put("uhid", patient.getUhid());
        return out;
    }

    public Tenant resolveActiveTenant(String slug) {
        if (slug == null || slug.isBlank()) {
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found");
        }
        Tenant tenant = tenantRepository.findBySlugIgnoreCaseAndDeletedAtIsNull(slug.trim())
                .orElseThrow(() -> new HospitalDomainException(
                        HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found"));
        if ("SUSPENDED".equalsIgnoreCase(String.valueOf(tenant.getStatus()))
                || "TERMINATED".equalsIgnoreCase(String.valueOf(tenant.getStatus()))) {
            throw new HospitalDomainException(
                    HttpStatus.FORBIDDEN,
                    "Hospital Unavailable",
                    "This hospital portal is currently unavailable."
            );
        }
        return tenant;
    }

    // DEMO ONLY: turn off OTP_DEMO_FIXED_CODE and OTP_DEMO_TENANT_IDS for real hospitals.
    private boolean isDemoFixedCodeMatch(Long tenantId, String otp) {
        return !demoFixedCode.isEmpty()
                && demoTenantIds.contains(tenantId)
                && demoFixedCode.equals(otp);
    }

    private void enforceRateLimitsAndCooldown(String ip, String uhidKey, Instant now) {
        Instant lastSent = resendCooldowns.get(uhidKey);
        if (lastSent != null && now.isBefore(lastSent.plusSeconds(rateLimitConfig.resendCooldownSeconds()))) {
            throw new HospitalDomainException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too Many Requests",
                    "Please wait " + rateLimitConfig.resendCooldownSeconds() + " seconds before requesting another OTP."
            );
        }
        if (rateLimitConfig.isIpLimitEnabled()
                && !rateLimitConfig.allowWindow(ipBuckets, ip, rateLimitConfig.maxPerIp(), now)) {
            throw new HospitalDomainException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too Many Requests",
                    "Too many OTP requests. Please try again later."
            );
        }
        if (!rateLimitConfig.allowWindow(uhidBuckets, uhidKey, rateLimitConfig.maxPerUhid(), now)) {
            throw new HospitalDomainException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too Many Requests",
                    "Too many OTP requests. Please try again later."
            );
        }
        resendCooldowns.put(uhidKey, now);
    }

    private HospitalDomainException invalidCredentials() {
        return new HospitalDomainException(
                HttpStatus.UNAUTHORIZED,
                "Invalid OTP",
                "Invalid verification details or OTP"
        );
    }

    private String normalizeUhid(String raw) {
        return raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
    }

    public static String last10Digits(String raw) {
        if (raw == null) {
            return "";
        }
        String digits = raw.replaceAll("\\D", "");
        if (digits.length() > 10) {
            return digits.substring(digits.length() - 10);
        }
        return digits;
    }

    public static String maskPhone(String raw) {
        String digits = raw == null ? "" : raw.replaceAll("\\D", "");
        if (digits.length() < 4) {
            return "****";
        }
        return "******" + digits.substring(digits.length() - 4);
    }

    private Set<Long> parseTenantIds(String raw) {
        if (raw == null || raw.isBlank()) {
            return Set.of();
        }
        return Arrays.stream(raw.split(","))
                .map(String::trim)
                .filter(s -> s.matches("\\d+"))
                .map(Long::parseLong)
                .collect(Collectors.toUnmodifiableSet());
    }

    private String extractClientIp(HttpServletRequest req) {
        return clientIpResolver.resolve(req);
    }
}
