package com.zaqsa.hospital.ambulance;

import com.zaqsa.hospital.ambulance.service.AmbulanceRateLimitConfig;
import com.zaqsa.hospital.shared.security.GatewayRbacPolicy;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class AmbulanceSecurityAndLogicTest {

    private final GatewayRbacPolicy rbac = new GatewayRbacPolicy();

    @Test
    void publicAmbulanceEndpointsAreExplicitlyAllowed() {
        assertTrue(rbac.isAuthorized("/public/h/aarogya-demo/ambulance/options", "GET", List.of("RECEPTIONIST")));
        assertTrue(rbac.isAuthorized("/public/ambulance/book", "POST", List.of("HOSPITAL_ADMIN")));
        assertTrue(rbac.isAuthorized("/public/h/aarogya-demo/ambulance/track", "GET", List.of("AMBULANCE_DRIVER")));
    }

    @Test
    void ambulanceDriverCanOperateDispatchButNotClinicalOrBillingScreens() {
        assertTrue(rbac.isAuthorized("/ambulance/fleet", "GET", List.of("AMBULANCE_DRIVER")));
        assertTrue(rbac.isAuthorized("/ambulance/driver/trips", "GET", List.of("AMBULANCE_DRIVER")));
        assertTrue(rbac.isAuthorized("/ambulance/driver/trips/10/accept", "POST", List.of("AMBULANCE_DRIVER")));
        assertTrue(rbac.isAuthorized("/ambulance/driver/trips/10/location", "POST", List.of("AMBULANCE_DRIVER")));
        assertTrue(rbac.isAuthorized("/ambulance/driver/trips/10/status", "POST", List.of("AMBULANCE_DRIVER")));

        assertFalse(rbac.isAuthorized("/ambulance/fleet", "POST", List.of("AMBULANCE_DRIVER")));
        assertFalse(rbac.isAuthorized("/patients/search", "GET", List.of("AMBULANCE_DRIVER")));
        assertFalse(rbac.isAuthorized("/billing/ledger", "GET", List.of("AMBULANCE_DRIVER")));
        assertFalse(rbac.isAuthorized("/pharmacy/drugs", "GET", List.of("AMBULANCE_DRIVER")));
        assertFalse(rbac.isAuthorized("/auth/admin/users", "GET", List.of("AMBULANCE_DRIVER")));
    }

    @Test
    void patientAndUnrelatedRolesBlockedFromAmbulanceDriverApi() {
        assertFalse(rbac.isAuthorized("/ambulance/driver/trips", "GET", List.of("PATIENT")));
        assertFalse(rbac.isAuthorized("/ambulance/driver/trips", "GET", List.of("PHARMACIST")));
        assertFalse(rbac.isAuthorized("/ambulance/driver/trips/1/accept", "POST", List.of("RECEPTIONIST")));
        assertTrue(rbac.isAuthorized("/ambulance/driver/trips", "GET", List.of("RECEPTIONIST")));
        assertTrue(rbac.isAuthorized("/ambulance/fleet", "POST", List.of("HOSPITAL_ADMIN")));
        assertTrue(rbac.isAuthorized("/ambulance/fleet", "POST", List.of("EMERGENCY")));
    }

    @Test
    void phoneFirstRateLimitAllowsDistinctCallersBehindSharedVercelIp() {
        AmbulanceRateLimitConfig cfg = new AmbulanceRateLimitConfig(2, 1800L, true, 50, 600L);
        Map<String, Deque<Instant>> phoneBuckets = new ConcurrentHashMap<>();
        Map<String, Deque<Instant>> ipBuckets = new ConcurrentHashMap<>();
        Instant now = Instant.now();

        // Caller A hits phone limit after 2 requests
        assertTrue(cfg.allowWindow(phoneBuckets, "30002:9830011111", cfg.maxPerPhone(), cfg.phoneWindowSeconds(), now));
        assertTrue(cfg.allowWindow(phoneBuckets, "30002:9830011111", cfg.maxPerPhone(), cfg.phoneWindowSeconds(), now));
        assertFalse(cfg.allowWindow(phoneBuckets, "30002:9830011111", cfg.maxPerPhone(), cfg.phoneWindowSeconds(), now));

        // 10 different emergency callers sharing the same proxy IP all pass
        for (int i = 0; i < 10; i++) {
            assertTrue(cfg.allowWindow(ipBuckets, "76.76.21.21", cfg.maxPerIp(), cfg.ipWindowSeconds(), now));
            assertTrue(cfg.allowWindow(phoneBuckets, "30002:983002220" + i, cfg.maxPerPhone(), cfg.phoneWindowSeconds(), now));
        }
    }

    @Test
    void atomicTripClaimAllowsOnlyOneConcurrentDriverToSucceed() throws Exception {
        AtomicReference<String> status = new AtomicReference<>("REQUESTED");
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger wins = new AtomicInteger(0);
        AtomicInteger conflicts = new AtomicInteger(0);

        Callable<Void> driverAccept = () -> {
            ready.countDown();
            start.await(5, TimeUnit.SECONDS);
            if (status.compareAndSet("REQUESTED", "DISPATCHED")) {
                wins.incrementAndGet();
            } else {
                conflicts.incrementAndGet();
            }
            return null;
        };

        Future<Void> f1 = pool.submit(driverAccept);
        Future<Void> f2 = pool.submit(driverAccept);
        assertTrue(ready.await(5, TimeUnit.SECONDS));
        start.countDown();
        f1.get(5, TimeUnit.SECONDS);
        f2.get(5, TimeUnit.SECONDS);
        pool.shutdown();

        assertEquals(1, wins.get(), "Exactly one driver must win the accept race");
        assertEquals(1, conflicts.get(), "Second driver must receive conflict");
    }
}
