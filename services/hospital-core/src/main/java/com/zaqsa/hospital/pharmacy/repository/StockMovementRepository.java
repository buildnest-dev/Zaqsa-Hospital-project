package com.zaqsa.hospital.pharmacy.repository;

import com.zaqsa.hospital.pharmacy.entity.MovementType;
import com.zaqsa.hospital.pharmacy.entity.StockMovement;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface StockMovementRepository extends JpaRepository<StockMovement, Long> {

    Page<StockMovement> findByStockItemIdOrderByPerformedAtDesc(Long stockItemId, Pageable pageable);

    Page<StockMovement> findByLocationIdOrderByPerformedAtDesc(Long locationId, Pageable pageable);

    List<StockMovement> findByReferenceTypeAndReferenceId(String referenceType, Long referenceId);

    Page<StockMovement> findByMovementTypeOrderByPerformedAtDesc(MovementType movementType, Pageable pageable);

    @Query("SELECT m FROM StockMovement m JOIN FETCH m.location l JOIN FETCH m.stockItem s " +
           "WHERE EXISTS (SELECT 1 FROM Branch b WHERE b.id = l.branchId AND b.tenantId = :tenantId) " +
           "AND (:stockItemId IS NULL OR s.id = :stockItemId) " +
           "AND (:locationId IS NULL OR l.id = :locationId) " +
           "ORDER BY m.performedAt DESC")
    Page<StockMovement> findByTenantAndFilters(@Param("tenantId") Long tenantId,
                                               @Param("stockItemId") Long stockItemId,
                                               @Param("locationId") Long locationId,
                                               Pageable pageable);
}
