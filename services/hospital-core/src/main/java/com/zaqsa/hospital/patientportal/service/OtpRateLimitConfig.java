package com.zaqsa.hospital.patientportal.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;

/**
 * Shared configurable OTP rate-limit & cooldown settings with safe defaults.
 */
@Component
public class OtpRateLimitConfig {

    private final boolean ipLimitEnabled;
    private final int maxPerIp;
    private final long rateWindowSeconds;
    private final int maxPerPhone;
    private final int maxPerUhid;
    private final long resendCooldownSeconds;

    public OtpRateLimitConfig() {
        this(true, 15, 900L, 6, 6, 60L);
    }

    @Autowired
    public OtpRateLimitConfig(
            @Value("${patient-portal.otp.ip-limit-enabled:true}") boolean ipLimitEnabled,
            @Value("${patient-portal.otp.max-per-ip:15}") int maxPerIp,
            @Value("${patient-portal.otp.rate-window-seconds:900}") long rateWindowSeconds,
            @Value("${patient-portal.otp.max-per-phone:6}") int maxPerPhone,
            @Value("${patient-portal.otp.max-per-uhid:6}") int maxPerUhid,
            @Value("${patient-portal.otp.resend-cooldown-seconds:60}") long resendCooldownSeconds) {
        this.ipLimitEnabled = ipLimitEnabled;
        this.maxPerIp = Math.max(1, maxPerIp);
        this.rateWindowSeconds = Math.max(1L, rateWindowSeconds);
        this.maxPerPhone = Math.max(1, maxPerPhone);
        this.maxPerUhid = Math.max(1, maxPerUhid);
        this.resendCooldownSeconds = Math.max(1L, resendCooldownSeconds);
    }

    public boolean isIpLimitEnabled() {
        return ipLimitEnabled;
    }

    public int maxPerIp() {
        return maxPerIp;
    }

    public long rateWindowSeconds() {
        return rateWindowSeconds;
    }

    public int maxPerPhone() {
        return maxPerPhone;
    }

    public int maxPerUhid() {
        return maxPerUhid;
    }

    public long resendCooldownSeconds() {
        return resendCooldownSeconds;
    }

    public boolean allowWindow(Map<String, Deque<Instant>> map, String key, int maxAllowed, Instant now) {
        Deque<Instant> q = map.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            Instant cutoff = now.minusSeconds(rateWindowSeconds);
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
