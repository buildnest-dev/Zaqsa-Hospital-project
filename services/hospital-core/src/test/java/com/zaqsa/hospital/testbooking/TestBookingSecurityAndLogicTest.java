package com.zaqsa.hospital.testbooking;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.patientportal.entity.PatientOtp;
import com.zaqsa.hospital.patientportal.repository.PatientOtpRepository;
import com.zaqsa.hospital.patientportal.service.OtpRateLimitConfig;
import com.zaqsa.hospital.patientportal.service.OtpSender;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.ClientIpResolver;
import com.zaqsa.hospital.shared.security.GatewayRbacPolicy;
import com.zaqsa.hospital.testbooking.repository.TestBookingRepository;
import com.zaqsa.hospital.testbooking.repository.TestCatalogRepository;
import com.zaqsa.hospital.testbooking.service.GuestTestBookingService;
import com.zaqsa.hospital.testbooking.service.TestBookingService;
import com.zaqsa.hospital.testbooking.service.TestBookingSyncService;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

class TestBookingSecurityAndLogicTest {

    @Test
    void rbacIsolatesPatientAndStaffTestBookingEndpoints() {
        GatewayRbacPolicy policy = new GatewayRbacPolicy();

        // Patient allowed on /patient/tests/...
        assertTrue(policy.isAuthorized("/patient/tests/catalog", "GET", List.of("PATIENT")));
        assertTrue(policy.isAuthorized("/patient/tests/bookings", "GET", List.of("PATIENT")));
        assertTrue(policy.isAuthorized("/patient/tests/bookings", "POST", List.of("PATIENT")));
        assertTrue(policy.isAuthorized("/patient/tests/bookings/42/cancel", "POST", List.of("PATIENT")));

        // Patient blocked on staff /test-bookings/...
        assertFalse(policy.isAuthorized("/test-bookings", "GET", List.of("PATIENT")));
        assertFalse(policy.isAuthorized("/test-bookings/42/check-in", "POST", List.of("PATIENT")));

        // Staff blocked on /patient/tests/...
        assertFalse(policy.isAuthorized("/patient/tests/catalog", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(policy.isAuthorized("/patient/tests/bookings", "POST", List.of("RECEPTIONIST")));
        assertFalse(policy.isAuthorized("/patient/tests/bookings", "GET", List.of("DOCTOR")));

        // Staff role scopes on /test-bookings/...
        assertTrue(policy.isAuthorized("/test-bookings", "GET", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/test-bookings", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/test-bookings", "POST", List.of("HOSPITAL_ADMIN")));
        assertTrue(policy.isAuthorized("/test-bookings/42/check-in", "POST", List.of("LAB_TECH")));
        assertTrue(policy.isAuthorized("/test-bookings/42/complete", "POST", List.of("RADIOLOGIST")));

        // Doctor gets GET-only access on /test-bookings, blocked from walk-in & mutations
        assertTrue(policy.isAuthorized("/test-bookings", "GET", List.of("DOCTOR")));
        assertFalse(policy.isAuthorized("/test-bookings", "POST", List.of("DOCTOR")));
        assertFalse(policy.isAuthorized("/test-bookings/42/check-in", "POST", List.of("DOCTOR")));

        // Unrelated staff roles blocked
        assertFalse(policy.isAuthorized("/test-bookings", "GET", List.of("PHARMACIST")));
        assertFalse(policy.isAuthorized("/test-bookings", "GET", List.of("NURSE")));

        // Link-patient limited to Admin/Receptionist; public test rules stay explicit
        assertTrue(policy.isAuthorized("/test-bookings/42/link-patient", "POST", List.of("RECEPTIONIST")));
        assertTrue(policy.isAuthorized("/test-bookings/42/link-patient", "POST", List.of("HOSPITAL_ADMIN")));
        assertFalse(policy.isAuthorized("/test-bookings/42/link-patient", "POST", List.of("DOCTOR")));
        assertFalse(policy.isAuthorized("/test-bookings/42/link-patient", "POST", List.of("PATIENT")));
        assertTrue(policy.isAuthorized("/public/h/aarogya-demo/tests/catalog", "GET", List.of("HOSPITAL_ADMIN")));
        assertFalse(policy.isAuthorized("/unknown/public/probe", "GET", List.of("HOSPITAL_ADMIN")));
    }

    @Test
    void clientIpResolverPreventsFakeXForwardedForBypass() {
        // Direct mode (trustProxyHeaders=false): ignores X-Forwarded-For completely
        ClientIpResolver directResolver = new ClientIpResolver(false);
        MockHttpServletRequest directReq = new MockHttpServletRequest();
        directReq.setRemoteAddr("198.51.100.10");
        directReq.addHeader("X-Forwarded-For", "1.2.3.4");
        assertEquals("198.51.100.10", directResolver.resolve(directReq));

        // Proxy mode (trustProxyHeaders=true behind Render/Vercel): takes rightmost proxy IP or True-Client-IP, never leftmost spoofed entry
        ClientIpResolver proxyResolver = new ClientIpResolver(true);
        MockHttpServletRequest xffReq = new MockHttpServletRequest();
        xffReq.setRemoteAddr("10.0.0.5");
        xffReq.addHeader("X-Forwarded-For", "1.2.3.4, 203.0.113.55");
        assertEquals("203.0.113.55", proxyResolver.resolve(xffReq));

        MockHttpServletRequest cfReq = new MockHttpServletRequest();
        cfReq.setRemoteAddr("10.0.0.5");
        cfReq.addHeader("X-Forwarded-For", "9.9.9.9, 8.8.8.8");
        cfReq.addHeader("CF-Connecting-IP", "203.0.113.77");
        assertEquals("203.0.113.77", proxyResolver.resolve(cfReq));
    }

    @Test
    void doctorOrderSyncFailureNeverThrows() {
        TestBookingRepository bookingRepo = Mockito.mock(TestBookingRepository.class);
        TestCatalogRepository catalogRepo = Mockito.mock(TestCatalogRepository.class);
        PatientRepository patientRepo = Mockito.mock(PatientRepository.class);
        LabOrderRepository labOrderRepo = Mockito.mock(LabOrderRepository.class);
        RadiologyOrderRepository radOrderRepo = Mockito.mock(RadiologyOrderRepository.class);

        when(bookingRepo.findFirstByTenantIdAndLabOrderId(30002L, 99L)).thenReturn(Optional.empty());
        when(patientRepo.findByTenantIdAndStatusNotOrderByCreatedAtDesc("30002", Patient.PatientStatus.MERGED))
                .thenThrow(new RuntimeException("Simulated DB timeout"));

        TestBookingSyncService sync = new TestBookingSyncService(
                bookingRepo, catalogRepo, patientRepo, labOrderRepo, radOrderRepo);

        LabOrder order = LabOrder.builder()
                .id(99L)
                .tenantId(30002L)
                .patientId(12345L)
                .encounterId(1L)
                .orderedBy(30004L)
                .build();

        assertDoesNotThrow(() -> sync.onDoctorLabOrderCreated(order));
    }

    @Test
    void otpIpLimitCanBeDisabledWhilePhoneAndCooldownLimitsStillApply() {
        OtpRateLimitConfig defaults = new OtpRateLimitConfig();
        assertTrue(defaults.isIpLimitEnabled());
        assertEquals(15, defaults.maxPerIp());
        assertEquals(900L, defaults.rateWindowSeconds());
        assertEquals(6, defaults.maxPerPhone());
        assertEquals(6, defaults.maxPerUhid());
        assertEquals(60L, defaults.resendCooldownSeconds());

        TenantRepository tenantRepo = Mockito.mock(TenantRepository.class);
        TestCatalogRepository catalogRepo = Mockito.mock(TestCatalogRepository.class);
        TestBookingRepository bookingRepo = Mockito.mock(TestBookingRepository.class);
        TestBookingService tbSvc = Mockito.mock(TestBookingService.class);
        PatientRepository patRepo = Mockito.mock(PatientRepository.class);
        PatientOtpRepository otpRepo = Mockito.mock(PatientOtpRepository.class);
        OtpSender sender = (tid, slug, u, m, otp) -> {};

        Tenant t = new Tenant();
        t.setId(30002L);
        t.setSlug("aarogya-demo");
        t.setStatus(Tenant.TenantStatus.ACTIVE);
        when(tenantRepo.findBySlugIgnoreCaseAndDeletedAtIsNull("aarogya-demo")).thenReturn(Optional.of(t));
        when(otpRepo.findByTenantIdAndPatientIdAndUsedFalse(Mockito.anyLong(), Mockito.anyString()))
                .thenReturn(List.of());
        when(otpRepo.save(Mockito.any(PatientOtp.class))).thenAnswer(inv -> inv.getArgument(0));

        // Disable IP limit with maxPerIp=1; multiple different phones from same IP must pass, same phone still hits cooldown (429)
        OtpRateLimitConfig noIpCfg = new OtpRateLimitConfig(false, 1, 900L, 6, 6, 60L);
        GuestTestBookingService guestSvc = new GuestTestBookingService(
                tenantRepo, catalogRepo, bookingRepo, tbSvc, patRepo, otpRepo,
                new BCryptPasswordEncoder(), sender, new ClientIpResolver(false), noIpCfg, "", "");

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("198.51.100.1");

        assertDoesNotThrow(() -> guestSvc.requestGuestOtp("aarogya-demo", "Guest A", "9800002001", null, req));
        assertDoesNotThrow(() -> guestSvc.requestGuestOtp("aarogya-demo", "Guest B", "9800002002", null, req));
        assertDoesNotThrow(() -> guestSvc.requestGuestOtp("aarogya-demo", "Guest C", "9800002003", null, req));

        HospitalDomainException cooldownEx = assertThrows(HospitalDomainException.class,
                () -> guestSvc.requestGuestOtp("aarogya-demo", "Guest A", "9800002001", null, req));
        assertEquals(429, cooldownEx.getStatus().value());
    }
}
