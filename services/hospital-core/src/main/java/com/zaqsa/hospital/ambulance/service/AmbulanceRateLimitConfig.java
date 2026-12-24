package com.zaqsa.hospital.ambulance.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;

/**
 * Phone-first rate limit configuration for public emergency ambulance bookings.
 * Keeps per-IP limits high and configurable so shared reverse-proxy IPs (e.g. Vercel -> Render)
 * do not block real emergencies from distinct callers.
 */
@Component
public class AmbulanceRateLimitConfig {

    private final int maxPerPhone;
    private final long phoneWindowSeconds;
    private final boolean ipLimitEnabled;
    private final int maxPerIp;
    private final long ipWindowSeconds;

    public AmbulanceRateLimitConfig() {
        this(5, 1800L, true, 120, 600L);
    }

    @Autowired
    public AmbulanceRateLimitConfig(
            @Value("${hospital.ambulance.rate-limit.phone-max:5}") int maxPerPhone,
            @Value("${hospital.ambulance.rate-limit.phone-window-seconds:1800}") long phoneWindowSeconds,
            @Value("${hospital.ambulance.rate-limit.ip-limit-enabled:true}") boolean ipLimitEnabled,
            @Value("${hospital.ambulance.rate-limit.ip-max:120}") int maxPerIp,
            @Value("${hospital.ambulance.rate-limit.ip-window-seconds:600}") long ipWindowSeconds) {
        this.maxPerPhone = Math.max(1, maxPerPhone);
        this.phoneWindowSeconds = Math.max(1L, phoneWindowSeconds);
        this.ipLimitEnabled = ipLimitEnabled;
        this.maxPerIp = Math.max(1, maxPerIp);
        this.ipWindowSeconds = Math.max(1L, ipWindowSeconds);
    }

    public int maxPerPhone() {
        return maxPerPhone;
    }

    public long phoneWindowSeconds() {
        return phoneWindowSeconds;
    }

    public boolean isIpLimitEnabled() {
        return ipLimitEnabled;
    }

    public int maxPerIp() {
        return maxPerIp;
    }

    public long ipWindowSeconds() {
        return ipWindowSeconds;
    }

    public boolean allowWindow(Map<String, Deque<Instant>> map, String key, int maxAllowed, long windowSeconds, Instant now) {
        Deque<Instant> q = map.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            Instant cutoff = now.minusSeconds(windowSeconds);
            while (!q.isEmpty() && q.peekFirst().isBefore(cutoff)) {
                q.pollFirst();
            }
            if (q.size() >= maxAllowed) {
                return false;
            }
            q.addLast(now);
            return true;
        }
    }
}
