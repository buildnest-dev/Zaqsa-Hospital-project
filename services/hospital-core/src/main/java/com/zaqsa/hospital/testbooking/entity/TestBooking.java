package com.zaqsa.hospital.testbooking.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(
        name = "test_bookings",
        uniqueConstraints = {
                @UniqueConstraint(
                        name = "uq_test_booking_token",
                        columnNames = {"tenant_id", "department", "booking_date", "token_number"}
                ),
                @UniqueConstraint(
                        name = "uq_test_booking_ref",
                        columnNames = {"tenant_id", "booking_reference"}
                )
        }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class TestBooking {

    public enum BookingSource {
        DIRECT, DOCTOR_REFERRAL
    }

    public enum BookingStatus {
        BOOKED, CHECKED_IN, IN_PROGRESS, COMPLETED, CANCELLED
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "tenant_id", nullable = false)
    private Long tenantId;

    @Column(name = "patient_id", length = 36)
    private String patientId;

    @Column(name = "guest_name", length = 150)
    private String guestName;

    @Column(name = "guest_phone", length = 30)
    private String guestPhone;

    @Column(name = "booking_reference", length = 24)
    private String bookingReference;

    @Column(name = "catalog_id")
    private Long catalogId;

    @Column(name = "test_name", nullable = false, length = 255)
    private String testName;

    @Column(name = "department", nullable = false, length = 64)
    private String department;

    @Column(name = "booking_date", nullable = false)
    private LocalDate bookingDate;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", nullable = false, length = 32)
    private BookingSource source;

    @Column(name = "referred_by_doctor_id")
    private Long referredByDoctorId;

    @Column(name = "encounter_id", length = 64)
    private String encounterId;

    @Column(name = "lab_order_id")
    private Long labOrderId;

    @Column(name = "radiology_order_id")
    private Long radiologyOrderId;

    @Column(name = "token_number")
    private Integer tokenNumber;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 32)
    @Builder.Default
    private BookingStatus status = BookingStatus.BOOKED;

    @Column(name = "notes", length = 500)
    private String notes;

    @Column(name = "created_at", nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();
}
