package com.zaqsa.hospital.patientportal.service;

/**
 * Pluggable delivery channel for patient login OTPs.
 */
public interface OtpSender {
    void sendOtp(Long tenantId, String hospitalSlug, String uhid, String maskedPhone, String otp);
}
