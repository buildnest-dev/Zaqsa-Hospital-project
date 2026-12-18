package com.zaqsa.hospital.inventory.service;

import com.zaqsa.hospital.inventory.config.TenantContext;
import com.zaqsa.hospital.inventory.dto.CssdCycleCreateDto;
import com.zaqsa.hospital.inventory.dto.CssdCycleDto;
import com.zaqsa.hospital.inventory.entity.CssdCycle;
import com.zaqsa.hospital.inventory.exception.BusinessRuleViolationException;
import com.zaqsa.hospital.inventory.exception.ResourceNotFoundException;
import com.zaqsa.hospital.inventory.repository.CssdCycleRepository;
import com.zaqsa.hospital.shared.config.RabbitMQConfig;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class CssdService {

    private final CssdCycleRepository cssdCycleRepository;
    private final RabbitMQConfig.SafeRabbitPublisher rabbitPublisher;
    private final TenantGuard tenantGuard;

    @Value("${zaqsa.inventory.rabbitmq.exchange:inventory.events}")
    private String exchangeName;

    @Value("${zaqsa.inventory.rabbitmq.routing-key.cssd-recalled:cssd.cycle.recalled}")
    private String cssdRecalledRoutingKey;

    public CssdCycleDto collectSet(CssdCycleCreateDto dto) {
        tenantGuard.verifyBranchAccess(dto.getBranchId());
        CssdCycle cycle = CssdCycle.builder()
                .branchId(dto.getBranchId())
                .setName(dto.getSetName())
                .setIdBarcode(dto.getSetIdBarcode())
                .sterilizationMethod(dto.getSterilizationMethod())
                .referenceProcedure(dto.getReferenceProcedure())
                .performedBy(dto.getPerformedBy())
                .status(CssdCycle.Status.COLLECTED)
                .collectedAt(LocalDateTime.now())
                .build();
        CssdCycle saved = cssdCycleRepository.save(cycle);
        log.info("Collected CSSD set id={} barcode={}", saved.getId(), saved.getSetIdBarcode());
        return toDto(saved);
    }

    public CssdCycleDto sterilizeSet(Long cycleId, String cycleNumber, String batchIndicator, Long performedBy) {
        CssdCycle cycle = findCycle(cycleId);
        if (cycle.getStatus() == CssdCycle.Status.RECALLED || cycle.getStatus() == CssdCycle.Status.RELEASED) {
            throw new BusinessRuleViolationException("Cannot sterilize CSSD cycle in status: " + cycle.getStatus());
        }
        cycle.setCycleNumber(cycleNumber);
        cycle.setBatchIndicator(batchIndicator);
        if (performedBy != null) {
            cycle.setPerformedBy(performedBy);
        }
        cycle.setSterilizedAt(LocalDateTime.now());
        cycle.setStatus(CssdCycle.Status.STERILIZED);
        return toDto(cssdCycleRepository.save(cycle));
    }

    public CssdCycleDto verifyCycle(Long cycleId, LocalDate expiryDate) {
        CssdCycle cycle = findCycle(cycleId);
        if (cycle.getStatus() != CssdCycle.Status.STERILIZED) {
            throw new BusinessRuleViolationException("CSSD cycle must be STERILIZED before verification. Current status: " + cycle.getStatus());
        }
        cycle.setExpiryDate(expiryDate != null ? expiryDate : LocalDate.now().plusDays(30));
        cycle.setStatus(CssdCycle.Status.CYCLE_VERIFIED);
        return toDto(cssdCycleRepository.save(cycle));
    }

    public CssdCycleDto releaseSet(Long cycleId, String issuedTo) {
        CssdCycle cycle = findCycle(cycleId);
        if (cycle.getStatus() != CssdCycle.Status.CYCLE_VERIFIED) {
            throw new BusinessRuleViolationException("CSSD cycle must be CYCLE_VERIFIED before release. Current status: " + cycle.getStatus());
        }
        cycle.setReleasedAt(LocalDateTime.now());
        if (issuedTo != null && !issuedTo.isBlank()) {
            cycle.setIssuedTo(issuedTo);
            cycle.setStatus(CssdCycle.Status.ISSUED);
        } else {
            cycle.setStatus(CssdCycle.Status.RELEASED);
        }
        return toDto(cssdCycleRepository.save(cycle));
    }

    public CssdCycleDto recallSet(Long cycleId, String reason) {
        CssdCycle cycle = findCycle(cycleId);
        cycle.setStatus(CssdCycle.Status.RECALLED);
        CssdCycle saved = cssdCycleRepository.save(cycle);

        Map<String, Object> event = Map.of(
                "tenantId", TenantContext.requireTenantId(),
                "cycleId", saved.getId(),
                "setIdBarcode", saved.getSetIdBarcode(),
                "cycleNumber", saved.getCycleNumber() != null ? saved.getCycleNumber() : "",
                "reason", reason != null ? reason : "Sterilization recall",
                "recalledAt", LocalDateTime.now().toString()
        );
        rabbitPublisher.publish(exchangeName, cssdRecalledRoutingKey, event);
        log.warn("Recalled CSSD cycle id={} barcode={} reason={}", saved.getId(), saved.getSetIdBarcode(), reason);
        return toDto(saved);
    }

    @Transactional(readOnly = true)
    public List<CssdCycleDto> listCycles(Long branchId, CssdCycle.Status status) {
        tenantGuard.verifyBranchAccess(branchId);
        List<CssdCycle> cycles = status != null
                ? cssdCycleRepository.findByBranchIdAndStatusOrderByCollectedAtDesc(branchId, status)
                : cssdCycleRepository.findByBranchIdOrderByCollectedAtDesc(branchId);
        return cycles.stream().map(this::toDto).toList();
    }

    private CssdCycle findCycle(Long id) {
        CssdCycle cycle = cssdCycleRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("CssdCycle", id));
        tenantGuard.verifyBranchAccess(cycle.getBranchId());
        return cycle;
    }

    private CssdCycleDto toDto(CssdCycle c) {
        return CssdCycleDto.builder()
                .id(c.getId())
                .uuid(c.getUuid())
                .branchId(c.getBranchId())
                .setName(c.getSetName())
                .setIdBarcode(c.getSetIdBarcode())
                .sterilizationMethod(c.getSterilizationMethod())
                .cycleNumber(c.getCycleNumber())
                .batchIndicator(c.getBatchIndicator())
                .status(c.getStatus())
                .collectedAt(c.getCollectedAt())
                .sterilizedAt(c.getSterilizedAt())
                .releasedAt(c.getReleasedAt())
                .expiryDate(c.getExpiryDate())
                .issuedTo(c.getIssuedTo())
                .referenceProcedure(c.getReferenceProcedure())
                .performedBy(c.getPerformedBy())
                .build();
    }
}
