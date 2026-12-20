package com.zaqsa.hospital.lab.service;

import com.zaqsa.hospital.lab.config.TenantContext;
import com.zaqsa.hospital.lab.dto.ApproveResultRequest;
import com.zaqsa.hospital.lab.dto.EnterResultRequest;
import com.zaqsa.hospital.lab.dto.LabResultDto;
import com.zaqsa.hospital.lab.dto.VerifyResultRequest;
import com.zaqsa.hospital.lab.entity.LabOrder;
import com.zaqsa.hospital.lab.entity.LabOrderStatus;
import com.zaqsa.hospital.lab.entity.LabResult;
import com.zaqsa.hospital.lab.event.LabEventPublisher;
import com.zaqsa.hospital.lab.exception.CriticalNotAcknowledgedException;
import com.zaqsa.hospital.lab.exception.InvalidStateTransitionException;
import com.zaqsa.hospital.lab.exception.ResourceNotFoundException;
import com.zaqsa.hospital.lab.mapper.LabMapper;
import com.zaqsa.hospital.lab.repository.LabOrderRepository;
import com.zaqsa.hospital.lab.repository.LabResultRepository;
import com.zaqsa.hospital.testbooking.service.TestBookingSyncService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class ResultService {

    private final LabOrderRepository labOrderRepository;
    private final LabResultRepository labResultRepository;
    private final CriticalResultService criticalResultService;
    private final LabEventPublisher labEventPublisher;
    private final LabMapper labMapper;
    private final TestBookingSyncService testBookingSyncService;

    @Transactional
    public List<LabResultDto> enterResult(Long orderId, EnterResultRequest request) {
        Long tenantId = TenantContext.getTenantId();
        LabOrder order = labOrderRepository.findByIdAndTenantId(orderId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab order not found with id=" + orderId));

        boolean isAmendment = Boolean.TRUE.equals(request.getIsAmendment());
        validateEntryState(order, isAmendment);

        if (isAmendment) {
            ensureNoPendingCriticalForOrder(orderId, tenantId);
        }

        List<LabResult> existingLatest = labResultRepository
                .findByOrderIdAndTenantIdAndIsLatestTrueOrderByIdAsc(orderId, tenantId);

        Map<String, LabResult> previousByParam = existingLatest.stream()
                .collect(Collectors.toMap(
                        r -> r.getParameterName().toLowerCase(),
                        Function.identity(),
                        (a, b) -> a
                ));

        if (!existingLatest.isEmpty() && isAmendment) {
            for (LabResult prev : existingLatest) {
                prev.setIsLatest(false);
            }
            labResultRepository.saveAll(existingLatest);
        }

        List<LabResult> savedResults = new ArrayList<>();
        for (EnterResultRequest.ResultParameter param : request.getParameters()) {
            LabResult previous = previousByParam.get(param.getName().toLowerCase());
            int nextVersion = (isAmendment && previous != null) ? previous.getVersion() + 1 : 1;
            Long parentResultId = (isAmendment && previous != null) ? previous.getId() : null;

            String effectiveRange = param.getNormalRange() != null
                    ? param.getNormalRange()
                    : order.getTest().getNormalRange();
            String effectiveUnit = param.getUnit() != null
                    ? param.getUnit()
                    : order.getTest().getUnit();

            boolean critical = Boolean.TRUE.equals(param.getIsCritical());
            boolean abnormal = critical || evaluateAbnormal(param.getIsAbnormal(), param.getValue(), effectiveRange);

            LabResult result = LabResult.builder()
                    .tenantId(tenantId)
                    .order(order)
                    .parameterName(param.getName())
                    .resultValue(param.getValue())
                    .unit(effectiveUnit)
                    .normalRange(effectiveRange)
                    .isAbnormal(abnormal)
                    .isCritical(critical)
                    .enteredBy(request.getEnteredBy())
                    .version(nextVersion)
                    .isLatest(true)
                    .parentResultId(parentResultId)
                    .amendmentReason(isAmendment ? request.getAmendmentReason() : null)
                    .build();

            LabResult saved = labResultRepository.save(result);
            savedResults.add(saved);

            if (critical) {
                criticalResultService.publishAlertEvent(order, saved);
            }
        }

        order.setStatus(LabOrderStatus.RESULTED);
        labOrderRepository.save(order);
        log.info("Entered {} result parameter(s) for orderId={}, amendment={}, tenantId={}",
                savedResults.size(), orderId, isAmendment, tenantId);

        return savedResults.stream().map(labMapper::toResultDto).toList();
    }

    @Transactional
    public LabResultDto verifyResult(Long resultId, VerifyResultRequest request) {
        Long tenantId = TenantContext.getTenantId();
        LabResult result = labResultRepository.findByIdAndTenantId(resultId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab result not found with id=" + resultId));

        ensureCriticalAcknowledged(result);

        LabOrder order = result.getOrder();
        if (order.getStatus() != LabOrderStatus.RESULTED && order.getStatus() != LabOrderStatus.IN_PROCESS) {
            throw new InvalidStateTransitionException(
                    "Result can only be verified when order is IN_PROCESS or RESULTED; current status is " + order.getStatus());
        }

        result.setVerifiedBy(request.getVerifiedBy());
        result.setVerifiedAt(LocalDateTime.now());
        LabResult saved = labResultRepository.save(result);

        if (order.getStatus() == LabOrderStatus.IN_PROCESS) {
            order.setStatus(LabOrderStatus.RESULTED);
            labOrderRepository.save(order);
        }

        log.info("Verified resultId={} for orderId={}, verifiedBy={}", resultId, order.getId(), request.getVerifiedBy());
        return labMapper.toResultDto(saved);
    }

    @Transactional
    public LabResultDto approveResult(Long resultId, ApproveResultRequest request) {
        Long tenantId = TenantContext.getTenantId();
        LabResult result = labResultRepository.findByIdAndTenantId(resultId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab result not found with id=" + resultId));

        LabOrder order = result.getOrder();
        ensureCriticalAcknowledged(result);
        ensureNoPendingCriticalForOrder(order.getId(), tenantId);

        if (order.getStatus() != LabOrderStatus.RESULTED) {
            throw new InvalidStateTransitionException(
                    "Order must be in RESULTED status to approve; current status is " + order.getStatus());
        }

        LocalDateTime now = LocalDateTime.now();
        List<LabResult> latestResults = labResultRepository
                .findByOrderIdAndTenantIdAndIsLatestTrueOrderByIdAsc(order.getId(), tenantId);
        for (LabResult r : latestResults) {
            r.setApprovedBy(request.getApprovedBy());
            r.setApprovedAt(now);
            if (request.getReportUrl() != null && !request.getReportUrl().isBlank()) {
                r.setReportUrl(request.getReportUrl());
            }
        }
        labResultRepository.saveAll(latestResults);

        order.setStatus(LabOrderStatus.APPROVED);
        labOrderRepository.save(order);
        log.info("Approved resultId={} and orderId={} by pathologist userId={}",
                resultId, order.getId(), request.getApprovedBy());

        LabResult updated = latestResults.stream()
                .filter(r -> r.getId().equals(resultId))
                .findFirst()
                .orElse(result);
        return labMapper.toResultDto(updated);
    }

    @Transactional
    public LabResultDto releaseResult(Long resultId, Long releasedBy) {
        Long tenantId = TenantContext.getTenantId();
        LabResult result = labResultRepository.findByIdAndTenantId(resultId, tenantId)
                .orElseThrow(() -> new ResourceNotFoundException("Lab result not found with id=" + resultId));

        LabOrder order = result.getOrder();
        ensureCriticalAcknowledged(result);
        ensureNoPendingCriticalForOrder(order.getId(), tenantId);

        if (order.getStatus() != LabOrderStatus.APPROVED) {
            throw new InvalidStateTransitionException(
                    "Order must be in APPROVED status before release; current status is " + order.getStatus());
        }

        LocalDateTime now = LocalDateTime.now();
        Long actor = releasedBy != null ? releasedBy : TenantContext.getUserId();
        List<LabResult> latestResults = labResultRepository
                .findByOrderIdAndTenantIdAndIsLatestTrueOrderByIdAsc(order.getId(), tenantId);
        boolean anyCritical = false;
        for (LabResult r : latestResults) {
            r.setReleasedBy(actor);
            r.setReleasedAt(now);
            if (Boolean.TRUE.equals(r.getIsCritical())) {
                anyCritical = true;
            }
        }
        labResultRepository.saveAll(latestResults);

        order.setStatus(LabOrderStatus.RELEASED);
        labOrderRepository.save(order);
        testBookingSyncService.onLabOrderCompleted(tenantId, order.getId());

        labEventPublisher.publishResultReleased(order, anyCritical);
        log.info("Released orderId={} (resultId={}), tenantId={}, anyCritical={}",
                order.getId(), resultId, tenantId, anyCritical);

        LabResult updated = latestResults.stream()
                .filter(r -> r.getId().equals(resultId))
                .findFirst()
                .orElse(result);
        return labMapper.toResultDto(updated);
    }

    private void validateEntryState(LabOrder order, boolean isAmendment) {
        LabOrderStatus current = order.getStatus();
        if (isAmendment) {
            if (current != LabOrderStatus.RESULTED
                    && current != LabOrderStatus.APPROVED
                    && current != LabOrderStatus.RELEASED) {
                throw new InvalidStateTransitionException(
                        "Amended results can only be entered for RESULTED, APPROVED, or RELEASED orders; current status is " + current);
            }
            return;
        }
        if (current != LabOrderStatus.SAMPLE_COLLECTED && current != LabOrderStatus.IN_PROCESS) {
            throw new InvalidStateTransitionException(
                    "Results can only be entered when order is SAMPLE_COLLECTED or IN_PROCESS; current status is " + current);
        }
    }

    private void ensureCriticalAcknowledged(LabResult result) {
        if (Boolean.TRUE.equals(result.getIsCritical()) && result.getCriticalAcknowledgedAt() == null) {
            throw new CriticalNotAcknowledgedException(
                    "Critical result id=" + result.getId() + " (" + result.getParameterName()
                            + ") must be acknowledged by an authorized clinician before further actions");
        }
    }

    private void ensureNoPendingCriticalForOrder(Long orderId, Long tenantId) {
        if (labResultRepository.existsByOrderIdAndTenantIdAndIsLatestTrueAndIsCriticalTrueAndCriticalAcknowledgedAtIsNull(
                orderId, tenantId)) {
            throw new CriticalNotAcknowledgedException(
                    "Order id=" + orderId + " has unacknowledged critical results; clinician acknowledgement is required first");
        }
    }

    private boolean evaluateAbnormal(Boolean explicitFlag, String value, String normalRange) {
        if (explicitFlag != null) {
            return explicitFlag;
        }
        if (value == null || normalRange == null || !normalRange.contains("-")) {
            return false;
        }
        try {
            double numericVal = Double.parseDouble(value.trim());
            String[] parts = normalRange.trim().split("-");
            if (parts.length == 2) {
                double low = Double.parseDouble(parts[0].trim());
                double high = Double.parseDouble(parts[1].trim());
                return numericVal < low || numericVal > high;
            }
        } catch (NumberFormatException ignored) {
            // Non-numeric qualitative result (e.g., "Positive", "Reactive")
        }
        return false;
    }
}
