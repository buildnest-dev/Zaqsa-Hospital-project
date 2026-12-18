package com.zaqsa.hospital.pharmacy.repository;

import com.zaqsa.hospital.pharmacy.entity.StockItem;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

@Repository
public interface StockItemRepository extends JpaRepository<StockItem, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM StockItem s WHERE s.drug.id = :drugId AND s.location.id = :locationId " +
           "AND s.quantity > 0 ORDER BY s.expiryDate ASC")
    List<StockItem> findByDrugAndLocationWithLock(@Param("drugId") Long drugId,
                                                  @Param("locationId") Long locationId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM StockItem s WHERE s.batchNumber = :batchNumber AND s.location.id = :locationId")
    Optional<StockItem> findByBatchNumberAndLocationWithLock(@Param("batchNumber") String batchNumber,
                                                             @Param("locationId") Long locationId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM StockItem s WHERE s.batchNumber = :batchNumber " +
           "AND s.drug.tenantId = :tenantId ORDER BY s.quantity DESC")
    List<StockItem> findByBatchNumberAndTenantWithLock(@Param("batchNumber") String batchNumber,
                                                       @Param("tenantId") Long tenantId);

    Optional<StockItem> findByLocationIdAndDrugIdAndBatchNumber(Long locationId, Long drugId, String batchNumber);

    @Query("SELECT s FROM StockItem s JOIN FETCH s.location LEFT JOIN FETCH s.drug " +
           "WHERE (s.drug.tenantId = :tenantId OR EXISTS " +
           "(SELECT 1 FROM Branch b WHERE b.id = s.location.branchId AND b.tenantId = :tenantId)) " +
           "AND (:locationId IS NULL OR s.location.id = :locationId)")
    Page<StockItem> findByTenantAndOptionalLocation(@Param("tenantId") Long tenantId,
                                                    @Param("locationId") Long locationId,
                                                    Pageable pageable);

    @Query("SELECT s FROM StockItem s JOIN FETCH s.drug d JOIN FETCH s.location " +
           "WHERE d.tenantId = :tenantId AND s.quantity > 0 " +
           "AND s.expiryDate IS NOT NULL AND s.expiryDate <= :thresholdDate " +
           "ORDER BY s.expiryDate ASC")
    List<StockItem> findExpiringSoon(@Param("tenantId") Long tenantId,
                                     @Param("thresholdDate") LocalDate thresholdDate);

    @Query("SELECT s FROM StockItem s JOIN FETCH s.drug d JOIN FETCH s.location " +
           "WHERE d.tenantId = :tenantId AND d.isActive = true " +
           "AND d.reorderLevel IS NOT NULL AND d.reorderLevel > 0 " +
           "AND s.quantity <= d.reorderLevel " +
           "ORDER BY s.quantity ASC")
    List<StockItem> findBelowReorderLevel(@Param("tenantId") Long tenantId);

    @Query("SELECT s FROM StockItem s JOIN FETCH s.location LEFT JOIN FETCH s.drug " +
           "WHERE (s.drug.tenantId = :tenantId OR EXISTS " +
           "(SELECT 1 FROM Branch b WHERE b.id = s.location.branchId AND b.tenantId = :tenantId)) " +
           "AND s.quantity > 0 AND s.expiryDate IS NOT NULL AND s.expiryDate < :today")
    List<StockItem> findExpiredWithPositiveQuantity(@Param("tenantId") Long tenantId,
                                                    @Param("today") LocalDate today);
}
