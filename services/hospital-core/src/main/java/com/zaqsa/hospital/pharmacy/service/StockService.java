package com.zaqsa.hospital.pharmacy.service;

import com.zaqsa.hospital.auth.entity.Branch;
import com.zaqsa.hospital.auth.repository.BranchRepository;
import com.zaqsa.hospital.pharmacy.config.TenantContext;
import com.zaqsa.hospital.pharmacy.dto.AdjustStockRequest;
import com.zaqsa.hospital.pharmacy.dto.ReceiveStockRequest;
import com.zaqsa.hospital.pharmacy.dto.StockItemDto;
import com.zaqsa.hospital.pharmacy.dto.StockMovementDto;
import com.zaqsa.hospital.pharmacy.entity.*;
import com.zaqsa.hospital.pharmacy.exception.ResourceNotFoundException;
import com.zaqsa.hospital.pharmacy.exception.StockInsufficientException;
import com.zaqsa.hospital.pharmacy.repository.DrugMasterRepository;
import com.zaqsa.hospital.pharmacy.repository.StockItemRepository;
import com.zaqsa.hospital.pharmacy.repository.StockLocationRepository;
import com.zaqsa.hospital.pharmacy.repository.StockMovementRepository;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class StockService {

    private final StockItemRepository stockItemRepository;
    private final StockLocationRepository stockLocationRepository;
    private final StockMovementRepository stockMovementRepository;
    private final DrugMasterRepository drugMasterRepository;
    private final BranchRepository branchRepository;
    private final TenantGuard tenantGuard;

    @Transactional
    public List<StockLocation> getLocations() {
        Long tenantId = TenantContext.getTenantId();
        List<StockLocation> locations = stockLocationRepository.findActiveByTenantId(tenantId);
        if (locations.isEmpty()) {
            List<Branch> branches = branchRepository.findAllByTenantIdOrderByNameAsc(tenantId);
            if (!branches.isEmpty()) {
                Branch primary = branches.get(0);
                StockLocation created = stockLocationRepository.save(StockLocation.builder()
                        .branchId(primary.getId())
                        .name(primary.getName() + " — Main Pharmacy")
                        .type(StockLocationType.MAIN_PHARMACY)
                        .isActive(true)
                        .build());
                log.info("Auto-provisioned default MAIN_PHARMACY location id={} for tenant={} branch={}",
                        created.getId(), tenantId, primary.getId());
                locations = List.of(created);
            }
        }
        return locations;
    }

    @Transactional
    public StockLocation createLocation(Long branchId, String name, StockLocationType type) {
        Long tenantId = TenantContext.getTenantId();
        Branch branch = branchRepository.findByIdAndTenantId(branchId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Branch not found for tenant: " + branchId));
        return stockLocationRepository.save(StockLocation.builder()
                .branchId(branch.getId())
                .name(name != null && !name.isBlank() ? name.trim() : branch.getName() + " Pharmacy")
                .type(type != null ? type : StockLocationType.MAIN_PHARMACY)
                .isActive(true)
                .build());
    }

    @Transactional(readOnly = true)
    public Page<StockItemDto> getStock(Long locationId, Pageable pageable) {
        Long tenantId = TenantContext.getTenantId();
        if (locationId != null) {
            StockLocation location = stockLocationRepository.findById(locationId)
                    .orElseThrow(() -> new ResourceNotFoundException("Stock location not found: " + locationId));
            tenantGuard.verifyBranchAccess(location.getBranchId());
        }
        return stockItemRepository.findByTenantAndOptionalLocation(tenantId, locationId, pageable)
                .map(this::toDto);
    }

    @Transactional(readOnly = true)
    public Page<StockMovementDto> getMovements(Long stockItemId, Long locationId, Pageable pageable) {
        Long tenantId = TenantContext.getTenantId();
        if (stockItemId != null) {
            StockItem item = stockItemRepository.findById(stockItemId)
                    .orElseThrow(() -> new ResourceNotFoundException("Stock item not found: " + stockItemId));
            tenantGuard.verifyBranchAccess(item.getLocation().getBranchId());
        }
        if (locationId != null) {
            StockLocation location = stockLocationRepository.findById(locationId)
                    .orElseThrow(() -> new ResourceNotFoundException("Stock location not found: " + locationId));
            tenantGuard.verifyBranchAccess(location.getBranchId());
        }
        return stockMovementRepository.findByTenantAndFilters(tenantId, stockItemId, locationId, pageable)
                .map(this::toMovementDto);
    }

    @Transactional
    public StockItemDto receiveStock(ReceiveStockRequest request) {
        Long tenantId = TenantContext.getTenantId();
        Long actorId = resolveActorId(request.getPerformedBy());

        StockLocation location = stockLocationRepository.findByIdAndTenantId(request.getLocationId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Stock location not found: " + request.getLocationId()));

        DrugMaster drug = null;
        if (request.getDrugId() != null) {
            drug = drugMasterRepository.findByIdAndTenantId(request.getDrugId(), tenantId)
                    .orElseThrow(() -> new ResourceNotFoundException("Drug not found: " + request.getDrugId()));
        }

        StockItem item = null;
        if (drug != null) {
            item = stockItemRepository.findByLocationIdAndDrugIdAndBatchNumber(
                    location.getId(), drug.getId(), request.getBatchNumber()).orElse(null);
        }

        if (item == null) {
            item = StockItem.builder()
                    .location(location)
                    .drug(drug)
                    .itemName(request.getItemName())
                    .itemCode(request.getItemCode() != null ? request.getItemCode()
                            : (drug != null ? drug.getDrugCode() : null))
                    .batchNumber(request.getBatchNumber())
                    .expiryDate(request.getExpiryDate())
                    .quantity(request.getQuantity())
                    .mrp(request.getMrp())
                    .costPrice(request.getCostPrice())
                    .manufacturer(request.getManufacturer())
                    .supplierId(request.getSupplierId())
                    .receivedAt(LocalDateTime.now())
                    .build();
        } else {
            item.setQuantity(item.getQuantity() + request.getQuantity());
            if (request.getMrp() != null) {
                item.setMrp(request.getMrp());
            }
            if (request.getCostPrice() != null) {
                item.setCostPrice(request.getCostPrice());
            }
            item.setReceivedAt(LocalDateTime.now());
        }

        StockItem saved = stockItemRepository.save(item);

        recordMovement(
                location,
                saved,
                MovementType.PURCHASE_RECEIPT,
                request.getQuantity(),
                request.getPurchaseOrderId() != null ? "purchase_order" : "direct_receipt",
                request.getPurchaseOrderId(),
                saved.getCostPrice(),
                request.getNotes() != null ? request.getNotes() : "Stock received for batch " + saved.getBatchNumber(),
                actorId
        );

        log.info("Received {} units of batch {} into location {}", request.getQuantity(), saved.getBatchNumber(), location.getId());
        return toDto(saved);
    }

    @Transactional
    public StockItem issueStock(StockItem stockItem,
                                int quantity,
                                MovementType issueType,
                                String referenceType,
                                Long referenceId,
                                Long performedBy,
                                String notes) {
        if (quantity <= 0) {
            throw new IllegalArgumentException("Issue quantity must be positive");
        }
        if (stockItem.getQuantity() < quantity) {
            throw new StockInsufficientException(
                    String.format("Insufficient stock for item %s (batch %s): available=%d, requested=%d",
                            stockItem.getItemName(), stockItem.getBatchNumber(), stockItem.getQuantity(), quantity));
        }

        stockItem.setQuantity(stockItem.getQuantity() - quantity);
        StockItem saved = stockItemRepository.save(stockItem);

        recordMovement(
                saved.getLocation(),
                saved,
                issueType != null ? issueType : MovementType.ISSUE_OPD,
                -quantity,
                referenceType,
                referenceId,
                saved.getCostPrice(),
                notes,
                resolveActorId(performedBy)
        );

        log.info("Issued {} units from stockItemId={} (batch={}), remaining={}",
                quantity, saved.getId(), saved.getBatchNumber(), saved.getQuantity());
        return saved;
    }

    @Transactional
    public StockItemDto adjustStock(AdjustStockRequest request) {
        if (request.getQuantityDelta() == 0) {
            throw new IllegalArgumentException("quantityDelta must be non-zero");
        }

        StockItem item = stockItemRepository.findById(request.getStockItemId())
                .orElseThrow(() -> new ResourceNotFoundException("Stock item not found: " + request.getStockItemId()));
        tenantGuard.verifyBranchAccess(item.getLocation().getBranchId());

        int newQty = item.getQuantity() + request.getQuantityDelta();
        if (newQty < 0) {
            throw new StockInsufficientException(
                    String.format("Adjustment would result in negative stock for item %s: current=%d, delta=%d",
                            item.getItemName(), item.getQuantity(), request.getQuantityDelta()));
        }

        item.setQuantity(newQty);
        StockItem saved = stockItemRepository.save(item);

        MovementType type = request.getMovementType() != null ? request.getMovementType() : MovementType.ADJUSTMENT;
        recordMovement(
                saved.getLocation(),
                saved,
                type,
                request.getQuantityDelta(),
                "stock_adjustment",
                saved.getId(),
                saved.getCostPrice(),
                request.getNotes() != null ? request.getNotes() : "Manual stock adjustment",
                resolveActorId(request.getPerformedBy())
        );

        log.info("Adjusted stockItemId={} by {} (type={}), newQty={}", saved.getId(), request.getQuantityDelta(), type, newQty);
        return toDto(saved);
    }

    @Transactional
    public StockItemDto returnStock(Long stockItemId,
                                    int quantity,
                                    Long referenceId,
                                    Long performedBy,
                                    String reason) {
        if (quantity <= 0) {
            throw new IllegalArgumentException("Return quantity must be positive");
        }

        StockItem item = stockItemRepository.findById(stockItemId)
                .orElseThrow(() -> new ResourceNotFoundException("Stock item not found: " + stockItemId));
        tenantGuard.verifyBranchAccess(item.getLocation().getBranchId());

        item.setQuantity(item.getQuantity() + quantity);
        StockItem saved = stockItemRepository.save(item);

        recordMovement(
                saved.getLocation(),
                saved,
                MovementType.RETURN_FROM_WARD,
                quantity,
                "pharmacy_return",
                referenceId,
                saved.getCostPrice(),
                reason != null ? reason : "Returned to pharmacy stock",
                resolveActorId(performedBy)
        );

        log.info("Returned {} units to stockItemId={} (batch={})", quantity, saved.getId(), saved.getBatchNumber());
        return toDto(saved);
    }

    @Transactional
    public List<StockMovementDto> writeOffExpired(Long performedBy) {
        Long tenantId = TenantContext.getTenantId();
        Long actorId = resolveActorId(performedBy);
        LocalDate today = LocalDate.now();

        List<StockItem> expiredItems = stockItemRepository.findExpiredWithPositiveQuantity(tenantId, today);
        List<StockMovementDto> movements = new ArrayList<>();

        for (StockItem item : expiredItems) {
            int qtyToWriteOff = item.getQuantity();
            item.setQuantity(0);
            stockItemRepository.save(item);

            StockMovement movement = recordMovement(
                    item.getLocation(),
                    item,
                    MovementType.EXPIRY_WRITE_OFF,
                    -qtyToWriteOff,
                    "expiry_write_off",
                    item.getId(),
                    item.getCostPrice(),
                    "Automatic expiry write-off for batch " + item.getBatchNumber() + " (expired " + item.getExpiryDate() + ")",
                    actorId
            );
            movements.add(toMovementDto(movement));
        }

        log.info("Wrote off {} expired stock batches for tenant={}", movements.size(), tenantId);
        return movements;
    }

    private StockMovement recordMovement(StockLocation location,
                                         StockItem stockItem,
                                         MovementType movementType,
                                         int quantity,
                                         String referenceType,
                                         Long referenceId,
                                         BigDecimal unitCost,
                                         String notes,
                                         Long performedBy) {
        StockMovement movement = StockMovement.builder()
                .location(location)
                .stockItem(stockItem)
                .movementType(movementType)
                .quantity(quantity)
                .referenceType(referenceType)
                .referenceId(referenceId)
                .unitCost(unitCost)
                .notes(notes)
                .performedBy(performedBy)
                .build();
        return stockMovementRepository.save(movement);
    }

    private Long resolveActorId(Long explicitUserId) {
        if (explicitUserId != null) {
            return explicitUserId;
        }
        Long ctxUser = TenantContext.getUserId();
        return ctxUser != null ? ctxUser : 1L;
    }

    public StockItemDto toDto(StockItem item) {
        return StockItemDto.builder()
                .id(item.getId())
                .locationId(item.getLocation().getId())
                .locationName(item.getLocation().getName())
                .drugId(item.getDrug() != null ? item.getDrug().getId() : null)
                .drugName(item.getDrug() != null ? item.getDrug().getName() : null)
                .itemName(item.getItemName())
                .itemCode(item.getItemCode())
                .batchNumber(item.getBatchNumber())
                .expiryDate(item.getExpiryDate())
                .quantity(item.getQuantity())
                .mrp(item.getMrp())
                .costPrice(item.getCostPrice())
                .manufacturer(item.getManufacturer())
                .supplierId(item.getSupplierId())
                .receivedAt(item.getReceivedAt())
                .isNarcotic(item.getDrug() != null ? item.getDrug().getIsNarcotic() : false)
                .reorderLevel(item.getDrug() != null ? item.getDrug().getReorderLevel() : null)
                .build();
    }

    public StockMovementDto toMovementDto(StockMovement m) {
        return StockMovementDto.builder()
                .id(m.getId())
                .uuid(m.getUuid())
                .locationId(m.getLocation().getId())
                .locationName(m.getLocation().getName())
                .stockItemId(m.getStockItem().getId())
                .itemName(m.getStockItem().getItemName())
                .batchNumber(m.getStockItem().getBatchNumber())
                .movementType(m.getMovementType())
                .quantity(m.getQuantity())
                .referenceType(m.getReferenceType())
                .referenceId(m.getReferenceId())
                .unitCost(m.getUnitCost())
                .notes(m.getNotes())
                .performedBy(m.getPerformedBy())
                .performedAt(m.getPerformedAt())
                .build();
    }
}
