package com.zaqsa.hospital.lab.service;

import com.zaqsa.hospital.lab.config.TenantContext;
import com.zaqsa.hospital.lab.dto.CollectSampleRequest;
import com.zaqsa.hospital.lab.dto.LabOrderDto;
import com.zaqsa.hospital.lab.dto.OrderTestRequest;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.entity.LabPriority;
import com.zaqsa.hospital.lab.entity.LabTestMaster;
import com.zaqsa.hospital.lab.exception.CriticalNotAcknowledgedException;
import com.zaqsa.hospital.lab.exception.InvalidStateTransitionException;
import com.zaqsa.hospital.lab.exception.ResourceNotFoundException;
import com.zaqsa.hospital.lab.mapper.LabMapper;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.lab.repository.LabResultRepository;
import com.zaqsa.hospital.lab.repository.LabTestMasterRepository;
import com.zaqsa.hospital.testbooking.service.TestBookingSyncService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class LabOrderService {

    private static final DateTimeFormatter BARCODE_DATE_FMT = DateTimeFormatter.ofPattern("yyMMdd");

    private final LabOrderRepository labOrderRepository;
    private final LabTestMasterRepository labTestMasterRepository;
    private final LabResultRepository labResultRepository;
    private final LabMapper labMapper;
    private final TestBookingSyncService testBookingSyncService;

    @Transactional
    public LabOrderDto order(OrderTestRequest request) {
        Long tenantId = TenantContext.getTenantId();
        LabTestMaster test = labTestMasterRepository.findByIdAndTenantId(request.getTestId(), tenantId)
                .orElseThrow(() -> new ResourceNotFoundException(
                        "Lab test not found with id=" + request.getTestId() + " for tenant=" + tenantId));

        if (!Boolean.TRUE.equals(test.getIsActive())) {
            throw new IllegalArgumentException("Lab test " + test.getCode() + " is inactive and cannot be ordered");
        }

        LabOrder order = LabOrder.builder()
                .tenantId(tenantId)
                .encounterId(request.getEncounterId())
                .patientId(request.getPatientId())
                .test(test)
                .priority(request.getPriority() != null ? request.getPriority() : LabPriority.ROUTINE)
                .status(LabOrderStatus.ORDERED)
                .orderedBy(request.getOrderedBy())
                .specimen(request.getSpecimen() != null ? request.getSpecimen() : test.getSpecimenType())
                .clinicalInfo(request.getClinicalInfo())
                .build();

        LabOrder saved = labOrderRepository.save(order);
        testBookingSyncService.onDoctorLabOrderCreated(saved);
        log.info("Created lab order id={}, testCode={}, patientId={}, tenantId={}",
                saved.getId(), test.getCode(), saved.getPatientId(), tenantId);
        return toDtoWithResults(saved, tenantId);
    }

    @Transactional(readOnly = true)
    public LabOrderDto getOrder(Long orderId) {
        Long tenantId = TenantContext.getTenantId();
        LabOrder order = labOrderRepository.findByIdAndTenantId(orderId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab order not found with id=" + orderId));
        return toDtoWithResults(order, tenantId);
    }

    @Transactional(readOnly = true)
    public LabOrderDto getOrderByBarcode(String barcode) {
        Long tenantId = TenantContext.getTenantId();
        LabOrder order = labOrderRepository.findByBarcodeAndTenantId(barcode, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab order not found with barcode=" + barcode));
        return toDtoWithResults(order, tenantId);
    }

    @Transactional
    public LabOrderDto cancel(Long orderId, Long cancelledBy, String reason) {
        Long tenantId = TenantContext.getTenantId();
        LabOrder order = labOrderRepository.findByIdAndTenantId(orderId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab order not found with id=" + orderId));

        if (order.getStatus() == LabOrderStatus.RELEASED || order.getStatus() == LabOrderStatus.CANCELLED) {
            throw new InvalidStateTransitionException(
                    "Cannot cancel lab order in status " + order.getStatus());
        }

        if (labResultRepository.existsByOrderIdAndTenantIdAndIsLatestTrueAndIsCriticalTrueAndCriticalAcknowledgedAtIsNull(
                orderId, tenantId)) {
            throw new CriticalNotAcknowledgedException(
                    "Critical result for order " + orderId + " must be acknowledged by a clinician before cancelling");
        }

        order.setStatus(LabOrderStatus.CANCELLED);
        order.setCancelledBy(cancelledBy != null ? cancelledBy : TenantContext.getUserId());
        order.setCancelledAt(LocalDateTime.now());
        order.setCancellationReason(reason);

        LabOrder saved = labOrderRepository.save(order);
        testBookingSyncService.onLabOrderCancelled(tenantId, saved.getId());
        log.info("Cancelled lab order id={}, tenantId={}, reason={}", orderId, tenantId, reason);
        return toDtoWithResults(saved, tenantId);
    }

    @Transactional
    public LabOrderDto collectSample(Long orderId, CollectSampleRequest request) {
        Long tenantId = TenantContext.getTenantId();
        LabOrder order = labOrderRepository.findByIdAndTenantId(orderId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab order not found with id=" + orderId));

        if (order.getStatus() != LabOrderStatus.ORDERED) {
            throw new InvalidStateTransitionException(
                    "Sample can only be collected from ORDERED status; current status is " + order.getStatus());
        }

        LocalDateTime collectionTime = request.getCollectionTime() != null
                ? request.getCollectionTime()
                : LocalDateTime.now();

        String barcode = (request.getBarcode() != null && !request.getBarcode().isBlank())
                ? request.getBarcode().trim()
                : generateBarcode(tenantId, collectionTime.toLocalDate());

        order.setBarcode(barcode);
        order.setSpecimen(request.getSpecimenType());
        order.setCollectionTime(collectionTime);
        order.setStatus(LabOrderStatus.SAMPLE_COLLECTED);

        LabOrder saved = labOrderRepository.save(order);
        log.info("Collected sample for orderId={}, barcode={}, tenantId={}", orderId, barcode, tenantId);
        return toDtoWithResults(saved, tenantId);
    }

    private String generateBarcode(Long tenantId, LocalDate collectionDate) {
        LocalDateTime startOfDay = collectionDate.atStartOfDay();
        LocalDateTime endOfDay = collectionDate.plusDays(1).atStartOfDay();
        long countToday = labOrderRepository.countCollectedToday(tenantId, startOfDay, endOfDay);
        long seq = countToday + 1;
        String datePart = collectionDate.format(BARCODE_DATE_FMT);
        String candidate = String.format("LAB-%s-%06d", datePart, seq);
        while (labOrderRepository.findByBarcodeAndTenantId(candidate, tenantId).isPresent()) {
            seq++;
            candidate = String.format("LAB-%s-%06d", datePart, seq);
        }
        return candidate;
    }

    private LabOrderDto toDtoWithResults(LabOrder order, Long tenantId) {
        LabOrderDto dto = labMapper.toOrderDto(order);
        List<com.zaqsa.hospital.lab.dto.LabResultDto> results = labResultRepository
                .findByOrderIdAndTenantIdAndIsLatestTrueOrderByIdAsc(order.getId(), tenantId)
                .stream()
                .map(labMapper::toResultDto)
                .toList();
        dto.setResults(results);
        return dto;
    }
}
