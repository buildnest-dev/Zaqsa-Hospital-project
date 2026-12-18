package com.zaqsa.hospital.inventory.service;

import com.zaqsa.hospital.inventory.config.TenantContext;
import com.zaqsa.hospital.inventory.dto.*;
import com.zaqsa.hospital.inventory.entity.PurchaseOrder;
import com.zaqsa.hospital.inventory.entity.PurchaseRequest;
import com.zaqsa.hospital.inventory.entity.PurchaseRequestItem;
import com.zaqsa.hospital.inventory.entity.Vendor;
import com.zaqsa.hospital.inventory.exception.BusinessRuleViolationException;
import com.zaqsa.hospital.inventory.exception.ResourceNotFoundException;
import com.zaqsa.hospital.inventory.repository.PurchaseOrderRepository;
import com.zaqsa.hospital.inventory.repository.PurchaseRequestRepository;
import com.zaqsa.hospital.inventory.repository.VendorRepository;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class ProcurementService {

    private final VendorRepository vendorRepository;
    private final PurchaseRequestRepository purchaseRequestRepository;
    private final PurchaseOrderRepository purchaseOrderRepository;
    private final TenantGuard tenantGuard;

    public VendorDto createVendor(VendorDto dto) {
        Long tenantId = TenantContext.requireTenantIdLong();
        Vendor vendor = Vendor.builder()
                .tenantId(tenantId)
                .name(dto.getName())
                .code(dto.getCode())
                .gstNumber(dto.getGstNumber())
                .contactName(dto.getContactName())
                .contactEmail(dto.getContactEmail())
                .contactPhone(dto.getContactPhone())
                .address(dto.getAddress())
                .isApproved(Boolean.TRUE.equals(dto.getIsApproved()))
                .isActive(dto.getIsActive() == null || dto.getIsActive())
                .build();
        Vendor saved = vendorRepository.save(vendor);
        log.info("Created vendor id={} name={} for tenant={}", saved.getId(), saved.getName(), tenantId);
        return toVendorDto(saved);
    }

    @Transactional(readOnly = true)
    public List<VendorDto> listVendors() {
        Long tenantId = TenantContext.requireTenantIdLong();
        return vendorRepository.findByTenantId(tenantId).stream()
                .map(this::toVendorDto)
                .toList();
    }

    public VendorDto approveVendor(Long vendorId) {
        Long tenantId = TenantContext.requireTenantIdLong();
        Vendor vendor = vendorRepository.findByIdAndTenantId(vendorId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Vendor", vendorId));
        vendor.setIsApproved(true);
        return toVendorDto(vendorRepository.save(vendor));
    }

    public PurchaseRequestDto createPurchaseRequest(PurchaseRequestCreateDto dto) {
        Long tenantId = TenantContext.requireTenantIdLong();
        if (dto.getBranchId() != null) {
            tenantGuard.verifyBranchAccess(dto.getBranchId());
        }
        PurchaseRequest pr = PurchaseRequest.builder()
                .tenantId(tenantId)
                .branchId(dto.getBranchId())
                .departmentId(dto.getDepartmentId())
                .requestedBy(dto.getRequestedBy())
                .priority(dto.getPriority() != null ? dto.getPriority() : PurchaseRequest.Priority.NORMAL)
                .status(PurchaseRequest.Status.PENDING)
                .build();

        for (PurchaseRequestItemDto itemDto : dto.getItems()) {
            PurchaseRequestItem item = PurchaseRequestItem.builder()
                    .purchaseRequest(pr)
                    .itemName(itemDto.getItemName())
                    .itemCode(itemDto.getItemCode())
                    .quantity(itemDto.getQuantity())
                    .unit(itemDto.getUnit())
                    .specifications(itemDto.getSpecifications())
                    .build();
            pr.getItems().add(item);
        }

        PurchaseRequest saved = purchaseRequestRepository.save(pr);
        log.info("Created purchase request id={} by user={} for tenant={}", saved.getId(), saved.getRequestedBy(), tenantId);
        return toPrDto(saved);
    }

    public PurchaseRequestDto approvePurchaseRequest(Long prId, Long approverId) {
        Long tenantId = TenantContext.requireTenantIdLong();
        PurchaseRequest pr = purchaseRequestRepository.findByIdAndTenantId(prId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("PurchaseRequest", prId));

        if (pr.getStatus() != PurchaseRequest.Status.PENDING) {
            throw new BusinessRuleViolationException("Only PENDING purchase requests can be approved. Current status: " + pr.getStatus());
        }
        if (pr.getRequestedBy().equals(approverId)) {
            throw new BusinessRuleViolationException("Segregation of duties violation: requester cannot approve their own purchase request");
        }

        pr.setStatus(PurchaseRequest.Status.APPROVED);
        pr.setApprovedBy(approverId);
        pr.setApprovedAt(LocalDateTime.now());
        PurchaseRequest saved = purchaseRequestRepository.save(pr);
        log.info("Approved purchase request id={} by approver={}", saved.getId(), approverId);
        return toPrDto(saved);
    }

    public PurchaseRequestDto rejectPurchaseRequest(Long prId, Long reviewerId) {
        Long tenantId = TenantContext.requireTenantIdLong();
        PurchaseRequest pr = purchaseRequestRepository.findByIdAndTenantId(prId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("PurchaseRequest", prId));

        if (pr.getStatus() != PurchaseRequest.Status.PENDING) {
            throw new BusinessRuleViolationException("Only PENDING purchase requests can be rejected. Current status: " + pr.getStatus());
        }
        if (pr.getRequestedBy().equals(reviewerId)) {
            throw new BusinessRuleViolationException("Segregation of duties violation: requester cannot review their own purchase request");
        }

        pr.setStatus(PurchaseRequest.Status.REJECTED);
        pr.setApprovedBy(reviewerId);
        pr.setApprovedAt(LocalDateTime.now());
        return toPrDto(purchaseRequestRepository.save(pr));
    }

    public PurchaseOrderDto createPurchaseOrder(PurchaseOrderCreateDto dto) {
        Long tenantId = TenantContext.requireTenantIdLong();
        PurchaseRequest pr = purchaseRequestRepository.findByIdAndTenantId(dto.getPrId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("PurchaseRequest", dto.getPrId()));

        if (pr.getStatus() != PurchaseRequest.Status.APPROVED) {
            throw new BusinessRuleViolationException("Purchase order can only be created from an APPROVED purchase request");
        }

        Vendor vendor = vendorRepository.findByIdAndTenantId(dto.getVendorId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Vendor", dto.getVendorId()));
        if (!Boolean.TRUE.equals(vendor.getIsApproved()) || !Boolean.TRUE.equals(vendor.getIsActive())) {
            throw new BusinessRuleViolationException("Vendor must be approved and active to issue a Purchase Order");
        }

        String poNumber = "PO-" + LocalDate.now().getYear() + "-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        PurchaseOrder po = PurchaseOrder.builder()
                .tenantId(tenantId)
                .prId(pr.getId())
                .vendorId(vendor.getId())
                .poNumber(poNumber)
                .poDate(dto.getPoDate() != null ? dto.getPoDate() : LocalDate.now())
                .expectedDelivery(dto.getExpectedDelivery())
                .totalAmount(dto.getTotalAmount())
                .taxAmount(dto.getTaxAmount() != null ? dto.getTaxAmount() : BigDecimal.ZERO)
                .status(PurchaseOrder.Status.DRAFT)
                .createdBy(dto.getCreatedBy())
                .build();

        PurchaseOrder savedPo = purchaseOrderRepository.save(po);
        pr.setStatus(PurchaseRequest.Status.ORDERED);
        purchaseRequestRepository.save(pr);

        log.info("Created PO number={} for PR={} vendor={}", savedPo.getPoNumber(), pr.getId(), vendor.getId());
        return toPoDto(savedPo);
    }

    @Transactional(readOnly = true)
    public List<PurchaseRequestDto> listPurchaseRequests() {
        Long tenantId = TenantContext.requireTenantIdLong();
        return purchaseRequestRepository.findByTenantIdOrderByCreatedAtDesc(tenantId).stream()
                .map(this::toPrDto)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<PurchaseOrderDto> listPurchaseOrders() {
        Long tenantId = TenantContext.requireTenantIdLong();
        return purchaseOrderRepository.findByTenantIdOrderByPoDateDesc(tenantId).stream()
                .map(this::toPoDto)
                .toList();
    }

    private VendorDto toVendorDto(Vendor v) {
        return VendorDto.builder()
                .id(v.getId())
                .tenantId(v.getTenantId())
                .name(v.getName())
                .code(v.getCode())
                .gstNumber(v.getGstNumber())
                .contactName(v.getContactName())
                .contactEmail(v.getContactEmail())
                .contactPhone(v.getContactPhone())
                .address(v.getAddress())
                .isApproved(v.getIsApproved())
                .isActive(v.getIsActive())
                .build();
    }

    private PurchaseRequestDto toPrDto(PurchaseRequest pr) {
        List<PurchaseRequestItemDto> itemDtos = pr.getItems().stream()
                .map(i -> PurchaseRequestItemDto.builder()
                        .id(i.getId())
                        .itemName(i.getItemName())
                        .itemCode(i.getItemCode())
                        .quantity(i.getQuantity())
                        .unit(i.getUnit())
                        .specifications(i.getSpecifications())
                        .build())
                .toList();
        return PurchaseRequestDto.builder()
                .id(pr.getId())
                .uuid(pr.getUuid())
                .tenantId(pr.getTenantId())
                .branchId(pr.getBranchId())
                .departmentId(pr.getDepartmentId())
                .requestedBy(pr.getRequestedBy())
                .status(pr.getStatus())
                .priority(pr.getPriority())
                .approvedBy(pr.getApprovedBy())
                .approvedAt(pr.getApprovedAt())
                .createdAt(pr.getCreatedAt())
                .items(itemDtos)
                .build();
    }

    private PurchaseOrderDto toPoDto(PurchaseOrder po) {
        return PurchaseOrderDto.builder()
                .id(po.getId())
                .uuid(po.getUuid())
                .tenantId(po.getTenantId())
                .prId(po.getPrId())
                .vendorId(po.getVendorId())
                .poNumber(po.getPoNumber())
                .poDate(po.getPoDate())
                .expectedDelivery(po.getExpectedDelivery())
                .totalAmount(po.getTotalAmount())
                .taxAmount(po.getTaxAmount())
                .status(po.getStatus())
                .createdBy(po.getCreatedBy())
                .build();
    }
}
