package com.zaqsa.hospital.testbooking.repository;

import com.zaqsa.hospital.testbooking.entity.TestBooking;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingSource;
import com.zaqsa.hospital.testbooking.entity.TestBooking.BookingStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface TestBookingRepository extends JpaRepository<TestBooking, Long> {

    Optional<TestBooking> findByIdAndTenantId(Long id, Long tenantId);

    Optional<TestBooking> findByIdAndTenantIdAndPatientId(Long id, Long tenantId, String patientId);

    List<TestBooking> findByTenantIdAndPatientIdOrderByBookingDateDescCreatedAtDesc(Long tenantId, String patientId);

    List<TestBooking> findByTenantIdAndSourceOrderByBookingDateDescTokenNumberAscCreatedAtDesc(
            Long tenantId, BookingSource source);

    Optional<TestBooking> findFirstByTenantIdAndLabOrderId(Long tenantId, Long labOrderId);

    Optional<TestBooking> findFirstByTenantIdAndRadiologyOrderId(Long tenantId, Long radiologyOrderId);

    Optional<TestBooking> findByTenantIdAndBookingReferenceIgnoreCase(Long tenantId, String bookingReference);

    boolean existsByTenantIdAndBookingReference(Long tenantId, String bookingReference);

    List<TestBooking> findByTenantIdAndTokenNumberOrderByBookingDateDescCreatedAtDesc(
            Long tenantId, Integer tokenNumber);

    @Query("""
            SELECT b FROM TestBooking b
            WHERE b.tenantId = :tenantId
              AND b.bookingDate >= :fromDate
              AND b.status IN :statuses
            """)
    List<TestBooking> findActiveFutureBookings(
            @Param("tenantId") Long tenantId,
            @Param("fromDate") LocalDate fromDate,
            @Param("statuses") List<BookingStatus> statuses
    );

    @Query("""
            SELECT COUNT(b) FROM TestBooking b
            WHERE b.tenantId = :tenantId
              AND UPPER(b.department) = UPPER(:department)
              AND b.bookingDate = :bookingDate
              AND b.status <> :cancelledStatus
            """)
    long countActiveByTenantAndDeptAndDate(
            @Param("tenantId") Long tenantId,
            @Param("department") String department,
            @Param("bookingDate") LocalDate bookingDate,
            @Param("cancelledStatus") BookingStatus cancelledStatus
    );

    @Query("""
            SELECT MAX(b.tokenNumber) FROM TestBooking b
            WHERE b.tenantId = :tenantId
              AND UPPER(b.department) = UPPER(:department)
              AND b.bookingDate = :bookingDate
            """)
    Integer findMaxTokenNumber(
            @Param("tenantId") Long tenantId,
            @Param("department") String department,
            @Param("bookingDate") LocalDate bookingDate
    );

    @Query("""
            SELECT b FROM TestBooking b
            WHERE b.tenantId = :tenantId
              AND UPPER(b.department) = UPPER(:department)
              AND b.bookingDate = :bookingDate
              AND b.tokenNumber IS NOT NULL
              AND b.status <> com.zaqsa.hospital.testbooking.entity.TestBooking$BookingStatus.CANCELLED
            ORDER BY b.tokenNumber ASC
            """)
    List<TestBooking> findDayTokenQueue(
            @Param("tenantId") Long tenantId,
            @Param("department") String department,
            @Param("bookingDate") LocalDate bookingDate
    );
}
