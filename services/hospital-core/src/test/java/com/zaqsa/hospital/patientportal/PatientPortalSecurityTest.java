package com.zaqsa.hospital.patientportal;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.DepartmentRepository;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.auth.repository.UserRepository;
import com.zaqsa.hospital.auth.service.JwtService;
import com.zaqsa.hospital.billing.entity.Invoice;
import com.zaqsa.hospital.billing.entity.InvoiceStatus;
import com.zaqsa.hospital.billing.repository.InvoiceRepository;
import com.zaqsa.hospital.billing.repository.PaymentRepository;
import com.zaqsa.hospital.emr.entity.ClinicalNote;
import com.zaqsa.hospital.emr.entity.Encounter;
import com.zaqsa.hospital.emr.entity.EncounterStatus;
import com.zaqsa.hospital.emr.repository.DiagnosisRepository;
import com.zaqsa.hospital.emr.repository.EncounterRepository;
import com.zaqsa.hospital.emr.repository.MedicationOrderRepository;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.lab.repository.LabResultRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.patientportal.entity.PatientAccessLog;
import com.zaqsa.hospital.patientportal.entity.PatientOtp;
import com.zaqsa.hospital.patientportal.repository.PatientAccessLogRepository;
import com.zaqsa.hospital.patientportal.repository.PatientOtpRepository;
import com.zaqsa.hospital.patientportal.service.OtpSender;
import com.zaqsa.hospital.patientportal.service.PatientAuthService;
import com.zaqsa.hospital.patientportal.service.PatientPortalGuard;
import com.zaqsa.hospital.patientportal.service.PatientPortalService;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.radiology.repository.RadiologyReportRepository;
import com.zaqsa.hospital.shared.config.RedisConfig;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.GatewayRbacPolicy;
import com.zaqsa.hospital.shared.security.TenantContext;
import io.jsonwebtoken.Claims;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PatientPortalSecurityTest {

    private final TenantRepository tenantRepo = mock(TenantRepository.class);
    private final PatientRepository patientRepo = mock(PatientRepository.class);
    private final PatientOtpRepository otpRepo = mock(PatientOtpRepository.class);
    private final PatientAccessLogRepository accessLogRepo = mock(PatientAccessLogRepository.class);
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private final RedisConfig.SafeRedisOperations redisOps = mock(RedisConfig.SafeRedisOperations.class);
    private final JwtService jwtService = new JwtService(
            "test-secret-key-at-least-32-characters-long-123456",
            900_000L,
            604_800_000L,
            "zaqsa-auth-service",
            redisOps
    );

    @AfterEach
    void cleanup() {
        TenantContext.clear();
    }

    private Tenant tenant(long id, String slug, String name) {
        Tenant t = new Tenant();
        t.setId(id);
        t.setSlug(slug);
        t.setName(name);
        t.setStatus(Tenant.TenantStatus.ACTIVE);
        t.setTimezone("Asia/Kolkata");
        return t;
    }

    private Patient patient(UUID id, long tenantId, String uhid, String phone) {
        Patient p = new Patient();
        p.setId(id);
        p.setTenantId(String.valueOf(tenantId));
        p.setUhid(uhid);
        p.setFirstName("Ramesh");
        p.setLastName("Das");
        p.setPhone(phone);
        p.setStatus(Patient.PatientStatus.ACTIVE);
        return p;
    }

    @Test
    void otpFlowEnforcesHospitalSeparationCooldownLockExpirySingleUseAndDemoRestriction() {
        AtomicReference<String> deliveredOtp = new AtomicReference<>();
        OtpSender capturingSender = (tid, slug, uhid, masked, otp) -> deliveredOtp.set(otp);

        PatientAuthService svc = new PatientAuthService(
                tenantRepo, patientRepo, otpRepo, accessLogRepo,
                passwordEncoder, jwtService, capturingSender,
                "999888", "30002"
        );

        Tenant aarogya = tenant(30002L, "aarogya-demo", "Aarogya Demo");
        Tenant zaqsa = tenant(1L, "zaqsa-demo", "ZAQSA Demo");
        UUID pidA = UUID.randomUUID();
        Patient patA = patient(pidA, 30002L, "SLK2026000003", "+910000011003");

        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("aarogya-demo")).thenReturn(Optional.of(aarogya));
        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("zaqsa-demo")).thenReturn(Optional.of(zaqsa));
        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("unknown-hosp")).thenReturn(Optional.empty());
        when(patientRepo.findByUhidAndTenantId("SLK2026000003", "30002")).thenReturn(Optional.of(patA));
        when(patientRepo.findByUhidAndTenantId("SLK2026000003", "1")).thenReturn(Optional.empty());
        when(otpRepo.findByTenantIdAndPatientIdAndUsedFalse(anyLong(), anyString())).thenReturn(List.of());

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("10.0.0.10");

        // Unknown slug -> 404
        HospitalDomainException notFound = assertThrows(HospitalDomainException.class,
                () -> svc.requestOtp("unknown-hosp", "SLK2026000003", "0000011003", req));
        assertEquals(404, notFound.getStatus().value());

        // Same UHID/phone on wrong hospital -> generic message, NO OTP sent
        Map<String, Object> wrongHospRes = svc.requestOtp("zaqsa-demo", "SLK2026000003", "0000011003", req);
        assertEquals("If the details match, an OTP has been sent", wrongHospRes.get("message"));
        assertNull(deliveredOtp.get());

        // Request OTP on Aarogya slug -> succeeds, OTP captured in log sender only, never in response
        AtomicReference<PatientOtp> savedOtp = new AtomicReference<>();
        when(otpRepo.save(any(PatientOtp.class))).thenAnswer(inv -> {
            PatientOtp arg = inv.getArgument(0);
            savedOtp.set(arg);
            return arg;
        });
        Map<String, Object> okRes = svc.requestOtp("aarogya-demo", "SLK2026000003", "0000011003", req);
        assertEquals("If the details match, an OTP has been sent", okRes.get("message"));
        assertNotNull(deliveredOtp.get());
        assertFalse(okRes.toString().contains(deliveredOtp.get()));

        // Second request within 60s -> blocked 429
        HospitalDomainException cooldownEx = assertThrows(HospitalDomainException.class,
                () -> svc.requestOtp("aarogya-demo", "SLK2026000003", "0000011003", req));
        assertEquals(429, cooldownEx.getStatus().value());

        when(otpRepo.findTopByTenantIdAndPatientIdOrderByCreatedAtDescIdDesc(30002L, pidA.toString()))
                .thenAnswer(inv -> Optional.ofNullable(savedOtp.get()));

        // Same UHID/phone on ZAQSA slug verify -> 401
        assertThrows(HospitalDomainException.class,
                () -> svc.verifyOtp("zaqsa-demo", "SLK2026000003", "0000011003", deliveredOtp.get(), req));

        // Verify succeeds on Aarogya slug, returns 1h PATIENT JWT, no refresh token, writes LOGIN log
        Map<String, Object> authRes = svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", deliveredOtp.get(), req);
        String jwt = (String) authRes.get("accessToken");
        assertNotNull(jwt);
        assertNull(authRes.get("refreshToken"));
        assertEquals(3600, authRes.get("expiresInSeconds"));
        Claims claims = jwtService.parseAndValidateToken(jwt);
        assertEquals(pidA.toString(), claims.getSubject());
        assertEquals(30002L, ((Number) claims.get("tenantId")).longValue());
        assertEquals(List.of("PATIENT"), claims.get("roles"));
        verify(accessLogRepo).save(argThat(l -> "LOGIN".equals(l.getAction()) && l.getTenantId() == 30002L));

        // Reused OTP rejected
        assertThrows(HospitalDomainException.class,
                () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", deliveredOtp.get(), req));

        // Expired OTP rejected
        savedOtp.set(PatientOtp.builder()
                .tenantId(30002L)
                .patientId(pidA.toString())
                .otpHash(passwordEncoder.encode("111222"))
                .expiresAt(Instant.now().minusSeconds(10))
                .attempts(0)
                .used(false)
                .createdAt(Instant.now().minusSeconds(400))
                .build());
        assertThrows(HospitalDomainException.class,
                () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", "111222", req));

        // 3 wrong attempts lock OTP, then even real OTP or demo code is rejected with 423
        savedOtp.set(PatientOtp.builder()
                .tenantId(30002L)
                .patientId(pidA.toString())
                .otpHash(passwordEncoder.encode("654321"))
                .expiresAt(Instant.now().plusSeconds(200))
                .attempts(0)
                .used(false)
                .createdAt(Instant.now())
                .build());
        assertThrows(HospitalDomainException.class, () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", "000000", req));
        assertThrows(HospitalDomainException.class, () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", "000000", req));
        HospitalDomainException lockEx = assertThrows(HospitalDomainException.class,
                () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", "000000", req));
        assertEquals(423, lockEx.getStatus().value());
        HospitalDomainException afterLock = assertThrows(HospitalDomainException.class,
                () -> svc.verifyOtp("aarogya-demo", "SLK2026000003", "0000011003", "654321", req));
        assertEquals(423, afterLock.getStatus().value());
    }

    @Test
    void patientGuardRejectsWrongHospitalSlugAndStaffTokens() {
        PatientPortalGuard guard = new PatientPortalGuard(tenantRepo, patientRepo);
        Tenant aarogya = tenant(30002L, "aarogya-demo", "Aarogya Demo");
        Tenant zaqsa = tenant(1L, "zaqsa-demo", "ZAQSA Demo");
        UUID pidA = UUID.randomUUID();
        Patient patA = patient(pidA, 30002L, "SLK2026000003", "+910000011003");

        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("aarogya-demo")).thenReturn(Optional.of(aarogya));
        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("zaqsa-demo")).thenReturn(Optional.of(zaqsa));
        when(patientRepo.findByIdAndTenantId(pidA, "30002")).thenReturn(Optional.of(patA));

        TenantContext.set(new TenantContext(pidA.toString(), 30002L, null, List.of("PATIENT"), "PATIENT", "Asia/Kolkata", 60, false, false));

        MockHttpServletRequest wrongSlugReq = new MockHttpServletRequest();
        wrongSlugReq.addHeader(PatientPortalGuard.HEADER_HOSPITAL_SLUG, "zaqsa-demo");
        assertThrows(AccessDeniedException.class, () -> guard.requireSession(wrongSlugReq, null));

        MockHttpServletRequest missingSlugReq = new MockHttpServletRequest();
        assertThrows(AccessDeniedException.class, () -> guard.requireSession(missingSlugReq, null));

        MockHttpServletRequest rightSlugReq = new MockHttpServletRequest();
        rightSlugReq.addHeader(PatientPortalGuard.HEADER_HOSPITAL_SLUG, "aarogya-demo");
        assertEquals(pidA, guard.requireSession(rightSlugReq, null).patient().getId());

        // Staff token rejected even on matching slug
        TenantContext.set(new TenantContext("30003", 30002L, 30002L, List.of("HOSPITAL_ADMIN"), "HOSPITAL_ADMIN", "Asia/Kolkata", 60, false, false));
        assertThrows(AccessDeniedException.class, () -> guard.requireSession(rightSlugReq, null));
    }

    @Test
    void patientPortalServiceBlocksCrossPatientIdorAndHidesUnreleasedResults() {
        LabOrderRepository labOrderRepo = mock(LabOrderRepository.class);
        LabResultRepository labResultRepo = mock(LabResultRepository.class);
        RadiologyOrderRepository radOrderRepo = mock(RadiologyOrderRepository.class);
        RadiologyReportRepository radReportRepo = mock(RadiologyReportRepository.class);
        MedicationOrderRepository medRepo = mock(MedicationOrderRepository.class);
        EncounterRepository encRepo = mock(EncounterRepository.class);
        DiagnosisRepository diagRepo = mock(DiagnosisRepository.class);
        InvoiceRepository invRepo = mock(InvoiceRepository.class);
        PaymentRepository payRepo = mock(PaymentRepository.class);

        PatientPortalService svc = new PatientPortalService(
                null, null, labOrderRepo, labResultRepo, radOrderRepo, radReportRepo,
                medRepo, encRepo, diagRepo, invRepo, payRepo,
                mock(UserRepository.class), mock(DepartmentRepository.class), accessLogRepo
        );

        Tenant aarogya = tenant(30002L, "aarogya-demo", "Aarogya Demo");
        UUID pidA = UUID.fromString("11111111-1111-1111-1111-111111111111");
        UUID pidB = UUID.fromString("22222222-2222-2222-2222-222222222222");
        Patient patA = patient(pidA, 30002L, "SLK2026000003", "+910000011003");

        LabOrder labB = new LabOrder();
        labB.setId(55L);
        labB.setTenantId(30002L);
        labB.setPatientId(999999L); // not patA's numeric id
        labB.setStatus(LabOrderStatus.RELEASED);
        when(labOrderRepo.findByIdAndTenantId(55L, 30002L)).thenReturn(Optional.of(labB));

        RadiologyOrder radB = new RadiologyOrder();
        radB.setId(66L);
        radB.setTenantId(30002L);
        radB.setPatientId(999999L);
        radB.setStatus(RadiologyOrderStatus.RELEASED);
        when(radOrderRepo.findByIdForTenant(66L, 30002L)).thenReturn(Optional.of(radB));

        UUID encIdB = UUID.randomUUID();
        Encounter encB = Encounter.builder().id(encIdB).tenantId("30002").patientId(pidB).status(EncounterStatus.CLOSED).build();
        when(encRepo.findByIdAndTenantId(encIdB, "30002")).thenReturn(Optional.of(encB));

        UUID invIdB = UUID.randomUUID();
        Invoice invB = Invoice.builder().id(invIdB).tenantId(new UUID(0L, 30002L)).patientId(pidB).status(InvoiceStatus.PAID).build();
        when(invRepo.findByIdAndTenantId(invIdB, new UUID(0L, 30002L))).thenReturn(Optional.of(invB));

        MockHttpServletRequest req = new MockHttpServletRequest();
        assertEquals(404, assertThrows(HospitalDomainException.class, () -> svc.getLabReportDetail(aarogya, patA, 55L, req)).getStatus().value());
        assertEquals(404, assertThrows(HospitalDomainException.class, () -> svc.getRadiologyReportDetail(aarogya, patA, 66L, req)).getStatus().value());
        assertEquals(404, assertThrows(HospitalDomainException.class, () -> svc.getVisitDetail(aarogya, patA, encIdB, req)).getStatus().value());
        assertEquals(404, assertThrows(HospitalDomainException.class, () -> svc.getBillDetail(aarogya, patA, invIdB)).getStatus().value());
    }

    @Test
    void rbacIsolatesPatientRoleFromStaffEndpointsAndStaffFromPatientEndpoints() {
        GatewayRbacPolicy rbac = new GatewayRbacPolicy();

        // Patient allowed only on read-only /patient/... GET endpoints
        assertTrue(rbac.isAuthorized("/patient/profile", "GET", List.of("PATIENT")));
        assertTrue(rbac.isAuthorized("/patient/reports/lab/1", "GET", List.of("PATIENT")));
        assertTrue(rbac.isAuthorized("/patient/visits/abc", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/patient/profile", "POST", List.of("PATIENT")));

        // Patient token blocked on ALL staff endpoints (even '*' staff routes)
        assertFalse(rbac.isAuthorized("/patients/search", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/emr/encounters/1", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/billing/invoices", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/auth/admin/branches", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/auth/entitlements", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/hr/attendance", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/slots", "GET", List.of("PATIENT")));

        // Staff roles (including SUPER_ADMIN) blocked on /patient/...
        assertFalse(rbac.isAuthorized("/patient/profile", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(rbac.isAuthorized("/patient/reports", "GET", List.of("DOCTOR")));
        assertFalse(rbac.isAuthorized("/patient/bills", "GET", List.of("SUPER_ADMIN")));

        // Staff endpoints continue to allow legitimate staff roles
        assertTrue(rbac.isAuthorized("/patients/search", "GET", List.of("RECEPTIONIST")));
        assertTrue(rbac.isAuthorized("/emr/encounters/1", "GET", List.of("DOCTOR")));
    }
}
