package com.zaqsa.hospital.testbooking.service;

import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.patient.entity.Patient;
import com.zaqsa.hospital.patient.repository.PatientRepository;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.shared.util.PatientNumericId;
import com.zaqsa.hospital.testbooking.entity.TestBooking;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingSource;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingStatus;
import com.zaqsa.hospital.testbooking.entity.TestCatalogItem;
import com.zaqsa.hospital.testbooking.repository.TestBookingRepository;
import com.zaqsa.hospital.testbooking.repository.TestCatalogRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Optional;

/**
 * Keeps doctor-ordered lab/radiology orders and test_bookings synchronized without ever
 * breaking existing clinical ordering flows.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TestBookingSyncService {

    public static final ZoneId INDIA_ZONE = ZoneId.of("Asia/Kolkata");

    private final TestBookingRepository bookingRepository;
    private final TestCatalogRepository catalogRepository;
    private final PatientRepository patientRepository;
    private final LabOrderRepository labOrderRepository;
    private final RadiologyOrderRepository radiologyOrderRepository;

    /**
     * Best-effort creation of a DOCTOR_REFERRAL booking when a clinician places a lab order.
     * Must never throw and abort the clinician's order.
     */
    public void onDoctorLabOrderCreated(LabOrder order) {
        if (order == null || order.getId() == null || order.getTenantId() == null) {
            return;
        }
        try {
            Long tenantId = order.getTenantId();
            if (bookingRepository.findFirstByTenantIdAndLabOrderId(tenantId, order.getId()).isPresent()) {
                return;
            }
            Optional<Patient> patientOpt = resolvePatientByNumericId(tenantId, order.getPatientId());
            if (patientOpt.isEmpty()) {
                return;
            }

            Optional<TestCatalogItem> catalogOpt = order.getTest() != null
                    ? catalogRepository.findFirstByTenantIdAndLabTestIdAndActiveTrue(tenantId, order.getTest().getId())
                    : Optional.empty();
            if (catalogOpt.isEmpty() && order.getTest() != null && order.getTest().getName() != null) {
                catalogOpt = catalogRepository.findFirstByTenantIdAndNameIgnoreCaseAndActiveTrue(
                        tenantId, order.getTest().getName());
            }

            String testName = catalogOpt.map(TestCatalogItem::getName)
                    .orElse(order.getTest() != null && order.getTest().getName() != null
                            ? order.getTest().getName()
                            : "Lab Test");
            String department = catalogOpt.map(TestCatalogItem::getDepartment)
                    .filter(d -> d != null && !d.isBlank())
                    .orElse("LAB");

            LocalDate bookingDate = order.getOrderedAt() != null
                    ? order.getOrderedAt().atZone(INDIA_ZONE).toLocalDate()
                    : LocalDate.now(INDIA_ZONE);

            TestBooking booking = TestBooking.builder()
                    .tenantId(tenantId)
                    .patientId(patientOpt.get().getId().toString())
                    .catalogId(catalogOpt.map(TestCatalogItem::getId).orElse(null))
                    .testName(testName)
                    .department(department)
                    .bookingDate(bookingDate)
                    .source(BookingSource.DOCTOR_REFERRAL)
                    .referredByDoctorId(order.getOrderedBy())
                    .encounterId(order.getEncounterId() != null ? String.valueOf(order.getEncounterId()) : null)
                    .labOrderId(order.getId())
                    .tokenNumber(null)
                    .status(BookingStatus.BOOKED)
                    .build();
            bookingRepository.save(booking);
        } catch (Exception ex) {
            log.warn("Non-fatal: failed to link DOCTOR_REFERRAL booking for labOrderId={}: {}",
                    order.getId(), ex.getMessage());
        }
    }

    /**
     * Best-effort creation of a DOCTOR_REFERRAL booking when a clinician places a radiology scan order.
     * Must never throw and abort the clinician's order.
     */
    public void onDoctorRadiologyOrderCreated(RadiologyOrder order) {
        if (order == null || order.getId() == null || order.getTenantId() == null) {
            return;
        }
        try {
            Long tenantId = order.getTenantId();
            if (bookingRepository.findFirstByTenantIdAndRadiologyOrderId(tenantId, order.getId()).isPresent()) {
                return;
            }
            Optional<Patient> patientOpt = resolvePatientByNumericId(tenantId, order.getPatientId());
            if (patientOpt.isEmpty()) {
                return;
            }

            Optional<TestCatalogItem> catalogOpt = order.getStudyDescription() != null
                    ? catalogRepository.findFirstByTenantIdAndNameIgnoreCaseAndActiveTrue(
                    tenantId, order.getStudyDescription())
                    : Optional.empty();
            if (catalogOpt.isEmpty() && order.getModality() != null) {
                catalogOpt = catalogRepository.findFirstByTenantIdAndModalityIgnoreCaseAndActiveTrue(
                        tenantId, order.getModality().name());
            }

            String testName = order.getStudyDescription() != null && !order.getStudyDescription().isBlank()
                    ? order.getStudyDescription()
                    : (order.getModality() != null ? order.getModality().name() + " Scan" : "Radiology Scan");
            String department = catalogOpt.map(TestCatalogItem::getDepartment)
                    .filter(d -> d != null && !d.isBlank())
                    .orElse("RADIOLOGY");

            LocalDate bookingDate = order.getOrderedAt() != null
                    ? order.getOrderedAt().atZone(INDIA_ZONE).toLocalDate()
                    : LocalDate.now(INDIA_ZONE);

            TestBooking booking = TestBooking.builder()
                    .tenantId(tenantId)
                    .patientId(patientOpt.get().getId().toString())
                    .catalogId(catalogOpt.map(TestCatalogItem::getId).orElse(null))
                    .testName(testName)
                    .department(department)
                    .bookingDate(bookingDate)
                    .source(BookingSource.DOCTOR_REFERRAL)
                    .referredByDoctorId(order.getOrderedBy())
                    .encounterId(order.getEncounterId() != null ? String.valueOf(order.getEncounterId()) : null)
                    .radiologyOrderId(order.getId())
                    .tokenNumber(null)
                    .status(BookingStatus.BOOKED)
                    .build();
            bookingRepository.save(booking);
        } catch (Exception ex) {
            log.warn("Non-fatal: failed to link DOCTOR_REFERRAL booking for radiologyOrderId={}: {}",
                    order.getId(), ex.getMessage());
        }
    }

    @Transactional
    public void onLabOrderCompleted(Long tenantId, Long labOrderId) {
        if (tenantId == null || labOrderId == null) return;
        bookingRepository.findFirstByTenantIdAndLabOrderId(tenantId, labOrderId).ifPresent(b -> {
            if (b.getStatus() != BookingStatus.CANCELLED && b.getStatus() != BookingStatus.COMPLETED) {
                b.setStatus(BookingStatus.COMPLETED);
                bookingRepository.save(b);
            }
        });
    }

    @Transactional
    public void onRadiologyOrderCompleted(Long tenantId, Long radiologyOrderId) {
        if (tenantId == null || radiologyOrderId == null) return;
        bookingRepository.findFirstByTenantIdAndRadiologyOrderId(tenantId, radiologyOrderId).ifPresent(b -> {
            if (b.getStatus() != BookingStatus.CANCELLED && b.getStatus() != BookingStatus.COMPLETED) {
                b.setStatus(BookingStatus.COMPLETED);
                bookingRepository.save(b);
            }
        });
    }

    @Transactional
    public void onLabOrderCancelled(Long tenantId, Long labOrderId) {
        if (tenantId == null || labOrderId == null) return;
        bookingRepository.findFirstByTenantIdAndLabOrderId(tenantId, labOrderId).ifPresent(b -> {
            if (b.getStatus() != BookingStatus.COMPLETED && b.getStatus() != BookingStatus.CANCELLED) {
                b.setStatus(BookingStatus.CANCELLED);
                bookingRepository.save(b);
            }
        });
    }

    @Transactional
    public void onRadiologyOrderCancelled(Long tenantId, Long radiologyOrderId) {
        if (tenantId == null || radiologyOrderId == null) return;
        bookingRepository.findFirstByTenantIdAndRadiologyOrderId(tenantId, radiologyOrderId).ifPresent(b -> {
            if (b.getStatus() != BookingStatus.COMPLETED && b.getStatus() != BookingStatus.CANCELLED) {
                b.setStatus(BookingStatus.CANCELLED);
                bookingRepository.save(b);
            }
        });
    }

    /**
     * When a test booking is cancelled from patient/staff screens, cancel any non-released linked order.
     */
    @Transactional
    public void cancelLinkedOrdersForBooking(TestBooking booking, Long actorUserId) {
        if (booking == null) return;
        if (booking.getLabOrderId() != null) {
            labOrderRepository.findByIdAndTenantId(booking.getLabOrderId(), booking.getTenantId()).ifPresent(order -> {
                if (order.getStatus() != LabOrderStatus.RELEASED && order.getStatus() != LabOrderStatus.CANCELLED) {
                    order.setStatus(LabOrderStatus.CANCELLED);
                    order.setCancelledBy(actorUserId);
                    order.setCancellationReason("Linked test booking cancelled");
                    labOrderRepository.save(order);
                }
            });
        }
        if (booking.getRadiologyOrderId() != null) {
            radiologyOrderRepository.findByIdForTenant(booking.getRadiologyOrderId(), booking.getTenantId()).ifPresent(order -> {
                if (order.getStatus() != RadiologyOrderStatus.RELEASED && order.getStatus() != RadiologyOrderStatus.CANCELLED) {
                    order.setStatus(RadiologyOrderStatus.CANCELLED);
                    radiologyOrderRepository.save(order);
                }
            });
        }
    }

    private Optional<Patient> resolvePatientByNumericId(Long tenantId, Long numericPatientId) {
        if (numericPatientId == null) return Optional.empty();
        for (Patient p : patientRepository.findByTenantIdAndStatusNotOrderByCreatedAtDesc(
                String.valueOf(tenantId), Patient.PatientStatus.MERGED)) {
            if (PatientNumericId.fromUuidAndUhid(p.getId(), p.getUhid()) == numericPatientId) {
                return Optional.of(p);
            }
        }
        return Optional.empty();
    }
}
