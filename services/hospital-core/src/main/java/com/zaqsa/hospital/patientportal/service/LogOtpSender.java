package com.zaqsa.hospital.patientportal.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Log-based OTP sender for development/MVP (OTP_MODE=log).
 * SMS delivery can implement {@link OtpSender} cleanly later.
 */
@Slf4j
@Component
public class LogOtpSender implements OtpSender {

    private final String otpMode;

    public LogOtpSender(@Value("${patient-portal.otp.mode:log}") String otpMode) {
        this.otpMode = otpMode == null ? "log" : otpMode.trim().toLowerCase();
    }

    @Override
    public void sendOtp(Long tenantId, String hospitalSlug, String uhid, String maskedPhone, String otp) {
        if ("log".equals(otpMode) || otpMode.isBlank()) {
            log.info("PATIENT_OTP_DELIVERY mode=log tenantId={} slug={} uhid={} phone={} otp={}",
                    tenantId, hospitalSlug, uhid, maskedPhone, otp);
        } else {
            log.warn("Unsupported OTP_MODE='{}'; OTP not dispatched externally for uhid={} slug={}",
                    otpMode, uhid, hospitalSlug);
        }
    }
}
