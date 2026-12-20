package com.zaqsa.hospital.radiology.service;

import com.zaqsa.hospital.shared.security.TenantContext;
import com.zaqsa.hospital.radiology.dto.OrderScanRequest;
import com.zaqsa.hospital.radiology.dto.RadiologyMapper;
import com.zaqsa.hospital.radiology.dto.RadiologyOrderDto;
import com.zaqsa.hospital.radiology.dto.SafetyCheckRequest;
import com.zaqsa.hospital.radiology.dto.ScheduleScanRequest;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.entity.RadiologyPriority;
import com.zaqsa.hospital.radiology.exception.InvalidStateTransitionException;
import com.zaqsa.hospital.radiology.exception.ResourceNotFoundException;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.testbooking.service.TestBookingSyncService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;

@Service
@RequiredArgsConstructor
@Slf4j
public class RadiologyOrderService {

    private static final DateTimeFormatter ACCESSION_DATE_FORMAT = DateTimeFormatter.ofPattern("yyMMdd");

    private final RadiologyOrderRepository orderRepository;
    private final RadiologyMapper mapper;
    private final TestBookingSyncService testBookingSyncService;

    @Transactional
    public RadiologyOrderDto orderScan(OrderScanRequest request) {
        RadiologyOrder order = RadiologyOrder.builder()
            .tenantId(requireTenantIdLong())
            .encounterId(request.getEncounterId())
            .patientId(request.getPatientId())
            .modality(request.getModality())
            .studyDescription(request.getStudyDescription())
            .indication(request.getIndication())
            .priority(request.getPriority() != null ? request.getPriority() : RadiologyPriority.ROUTINE)
            .status(RadiologyOrderStatus.ORDERED)
            .orderedBy(request.getOrderedBy())
            .orderedAt(LocalDateTime.now())
            .radiologistId(request.getRadiologistId())
            .contraindications(request.getContraindications())
            .build();

        RadiologyOrder saved = orderRepository.save(order);
        testBookingSyncService.onDoctorRadiologyOrderCreated(saved);
        log.info("Created radiology order id={}, uuid={}, modality={}, priority={}",
            saved.getId(), saved.getUuid(), saved.getModality(), saved.getPriority());
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyOrderDto scheduleScan(Long orderId, ScheduleScanRequest request) {
        RadiologyOrder order = findOrderOrThrow(orderId);
        if (order.getStatus() != RadiologyOrderStatus.ORDERED
            && order.getStatus() != RadiologyOrderStatus.SCHEDULED) {
            throw new InvalidStateTransitionException(
                "Cannot schedule order " + orderId + " in status " + order.getStatus());
        }

        order.setScheduledAt(request.getScheduledAt());
        if (request.getRadiologistId() != null) {
            order.setRadiologistId(request.getRadiologistId());
        }
        order.setStatus(RadiologyOrderStatus.SCHEDULED);

        RadiologyOrder saved = orderRepository.save(order);
        log.info("Scheduled radiology order id={} at {}", saved.getId(), saved.getScheduledAt());
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyOrderDto safetyCheck(Long orderId, SafetyCheckRequest request) {
        RadiologyOrder order = findOrderOrThrow(orderId);
        if (order.getStatus() != RadiologyOrderStatus.SCHEDULED
            && order.getStatus() != RadiologyOrderStatus.ORDERED) {
            throw new InvalidStateTransitionException(
                "Cannot perform safety check on order " + orderId + " in status " + order.getStatus());
        }

        if (request.getContraindications() != null && !request.getContraindications().isBlank()) {
            order.setContraindications(request.getContraindications());
        }

        if (!Boolean.TRUE.equals(request.getCleared())) {
            orderRepository.save(order);
            throw new InvalidStateTransitionException(
                "Safety check failed for order " + orderId + "; contraindications must be resolved before acquisition");
        }

        order.setStatus(RadiologyOrderStatus.SAFETY_CHECKED);
        RadiologyOrder saved = orderRepository.save(order);
        log.info("Safety check passed for radiology order id={}", saved.getId());
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyOrderDto acquireImages(Long orderId) {
        RadiologyOrder order = findOrderOrThrow(orderId);
        if (order.getStatus() != RadiologyOrderStatus.SAFETY_CHECKED) {
            throw new InvalidStateTransitionException(
                "Cannot acquire images for order " + orderId + " in status " + order.getStatus()
                    + "; safety check must be completed first");
        }

        if (order.getAccessionNumber() == null || order.getAccessionNumber().isBlank()) {
            order.setAccessionNumber(generateAccessionNumber());
        }
        order.setAcquiredAt(LocalDateTime.now());
        order.setStatus(RadiologyOrderStatus.ACQUIRED);

        RadiologyOrder saved = orderRepository.save(order);
        log.info("Acquired images for radiology order id={}, accession={}",
            saved.getId(), saved.getAccessionNumber());
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyOrderDto cancelOrder(Long orderId) {
        RadiologyOrder order = findOrderOrThrow(orderId);
        if (order.getStatus() == RadiologyOrderStatus.RELEASED
            || order.getStatus() == RadiologyOrderStatus.CANCELLED) {
            throw new InvalidStateTransitionException(
                "Cannot cancel order " + orderId + " in status " + order.getStatus());
        }
        order.setStatus(RadiologyOrderStatus.CANCELLED);
        RadiologyOrder saved = orderRepository.save(order);
        testBookingSyncService.onRadiologyOrderCancelled(requireTenantIdLong(), saved.getId());
        return mapper.toDto(saved);
    }

    @Transactional(readOnly = true)
    public RadiologyOrderDto getOrder(Long orderId) {
        return mapper.toDto(findOrderOrThrow(orderId));
    }

    @Transactional(readOnly = true)
    public List<RadiologyOrderDto> getOrdersByEncounter(Long encounterId) {
        return orderRepository.findByEncounterIdForTenant(encounterId, requireTenantIdLong())
            .stream()
            .map(mapper::toDto)
            .toList();
    }

    @Transactional(readOnly = true)
    public List<RadiologyOrderDto> getOrdersByPatient(Long patientId) {
        return orderRepository.findByPatientIdForTenant(patientId, requireTenantIdLong())
            .stream()
            .map(mapper::toDto)
            .toList();
    }

    @Transactional(readOnly = true)
    public List<RadiologyOrderDto> getOrdersByStatus(RadiologyOrderStatus status) {
        return orderRepository.findByStatusForTenant(status, requireTenantIdLong())
            .stream()
            .map(mapper::toDto)
            .toList();
    }

    public RadiologyOrder findOrderOrThrow(Long orderId) {
        return orderRepository.findByIdForTenant(orderId, requireTenantIdLong())
            .orElseThrow(() -> new ResourceNotFoundException("Radiology order not found: " + orderId));
    }

    private Long requireTenantIdLong() {
        String raw = TenantContext.getCurrentTenant();
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("Missing X-Tenant-Id context");
        }
        return Long.parseLong(raw.trim());
    }

    private String generateAccessionNumber() {
        String datePart = LocalDate.now().format(ACCESSION_DATE_FORMAT);
        String prefix = "RAD-" + datePart + "-";
        long nextSeq = orderRepository.countByAccessionNumberStartingWith(prefix) + 1;
        return String.format("%s%04d", prefix, nextSeq);
    }
}
