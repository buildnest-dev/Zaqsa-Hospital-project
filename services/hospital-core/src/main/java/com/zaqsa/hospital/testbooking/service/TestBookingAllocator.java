package com.zaqsa.hospital.testbooking.service;

import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.testbooking.entity.TestBooking;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingSource;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingStatus;
import com.zaqsa.hospital.testbooking.repository.TestBookingRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;

@Service
@RequiredArgsConstructor
public class TestBookingAllocator {

    private static final int DEFAULT_DAILY_CAPACITY = 50;

    private final TestBookingRepository bookingRepository;
    private final TenantRepository tenantRepository;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public TestBooking createDirectBookingWithToken(
            Long tenantId,
            String patientId,
            String guestName,
            String guestPhone,
            String bookingReference,
            Long catalogId,
            String testName,
            String department,
            LocalDate bookingDate,
            String notes
    ) {
        int dailyCapacity = resolveDailyCapacity(tenantId);
        long activeCount = bookingRepository.countActiveByTenantAndDeptAndDate(
                tenantId, department, bookingDate, BookingStatus.CANCELLED);
        if (activeCount >= dailyCapacity) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Daily Capacity Reached",
                    "Daily test booking limit (" + dailyCapacity + ") reached for " + department + " on " + bookingDate
            );
        }

        Integer maxToken = bookingRepository.findMaxTokenNumber(tenantId, department, bookingDate);
        int nextToken = (maxToken != null ? maxToken : 0) + 1;

        TestBooking booking = TestBooking.builder()
                .tenantId(tenantId)
                .patientId(patientId)
                .guestName(guestName)
                .guestPhone(guestPhone)
                .bookingReference(bookingReference)
                .catalogId(catalogId)
                .testName(testName)
                .department(department)
                .bookingDate(bookingDate)
                .source(BookingSource.DIRECT)
                .tokenNumber(nextToken)
                .status(BookingStatus.BOOKED)
                .notes(notes)
                .build();

        return bookingRepository.saveAndFlush(booking);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public TestBooking checkInWithTokenAllocation(Long tenantId, Long bookingId) {
        TestBooking booking = bookingRepository.findByIdAndTenantId(bookingId, tenantId)
                .orElseThrow(() -> new HospitalDomainException(
                        HttpStatus.NOT_FOUND, "Not Found", "Test booking not found"));

        if (booking.getStatus() != BookingStatus.BOOKED) {
            throw new HospitalDomainException(
                    HttpStatus.CONFLICT,
                    "Invalid Booking State",
                    "Only BOOKED test appointments can be checked in (current: " + booking.getStatus() + ")"
            );
        }

        if (booking.getTokenNumber() == null) {
            Integer maxToken = bookingRepository.findMaxTokenNumber(
                    tenantId, booking.getDepartment(), booking.getBookingDate());
            booking.setTokenNumber((maxToken != null ? maxToken : 0) + 1);
        }
        booking.setStatus(BookingStatus.CHECKED_IN);
        return bookingRepository.saveAndFlush(booking);
    }

    private int resolveDailyCapacity(Long tenantId) {
        return tenantRepository.findByIdAndDeletedAtIsNull(tenantId)
                .map(Tenant::getTestBookingDailyCapacity)
                .filter(c -> c != null && c > 0)
                .orElse(DEFAULT_DAILY_CAPACITY);
    }
}
