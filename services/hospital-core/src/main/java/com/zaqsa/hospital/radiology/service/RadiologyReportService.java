package com.zaqsa.hospital.radiology.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaqsa.hospital.shared.config.MinioConfig;
import com.zaqsa.hospital.radiology.dto.RadiologyMapper;
import com.zaqsa.hospital.radiology.dto.RadiologyReportDto;
import com.zaqsa.hospital.radiology.dto.RadiologyReportRequest;
import com.zaqsa.hospital.radiology.entity.RadiologyOrder;
import com.zaqsa.hospital.radiology.entity.RadiologyOrderStatus;
import com.zaqsa.hospital.radiology.entity.RadiologyReport;
import com.zaqsa.hospital.radiology.event.RadiologyEventPublisher;
import com.zaqsa.hospital.radiology.exception.InvalidStateTransitionException;
import com.zaqsa.hospital.radiology.exception.ResourceNotFoundException;
import com.zaqsa.hospital.radiology.repository.RadiologyOrderRepository;
import com.zaqsa.hospital.radiology.repository.RadiologyReportRepository;
import com.zaqsa.hospital.shared.security.TenantGuard;
import com.zaqsa.hospital.testbooking.service.TestBookingSyncService;
import io.minio.MinioClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class RadiologyReportService {

    private final RadiologyReportRepository reportRepository;
    private final RadiologyOrderRepository orderRepository;
    private final RadiologyOrderService orderService;
    private final RadiologyMapper mapper;
    private final MinioConfig minioConfig;
    private final MinioClient minioClient;
    private final ObjectMapper objectMapper;
    private final RadiologyEventPublisher eventPublisher;
    private final TestBookingSyncService testBookingSyncService;

    @Transactional
    public RadiologyReportDto createReport(Long orderId, RadiologyReportRequest request) {
        RadiologyOrder order = orderService.findOrderOrThrow(orderId);
        if (order.getStatus() != RadiologyOrderStatus.ACQUIRED) {
            throw new InvalidStateTransitionException(
                "Cannot create report for order " + orderId + " in status " + order.getStatus()
                    + "; images must be acquired first");
        }
        if (reportRepository.findByOrderIdAndIsCurrentTrue(orderId).isPresent()) {
            throw new InvalidStateTransitionException(
                "A current report already exists for order " + orderId + "; use amend instead");
        }

        RadiologyReport report = RadiologyReport.builder()
            .orderId(orderId)
            .findings(request.getFindings())
            .impression(request.getImpression())
            .recommendations(request.getRecommendations())
            .imageUrls(request.getImageUrls())
            .dicomStudyUid(request.getDicomStudyUid())
            .version(1)
            .isCurrent(Boolean.TRUE)
            .reportedBy(request.getReportedBy())
            .reportedAt(LocalDateTime.now())
            .build();

        RadiologyReport saved = reportRepository.save(report);
        order.setStatus(RadiologyOrderStatus.REPORTED);
        orderRepository.save(order);

        log.info("Created radiology report id={}, orderId={}, version=1", saved.getId(), orderId);
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyReportDto signReport(Long reportId, Long signedBy) {
        if (signedBy == null) {
            throw new IllegalArgumentException("signedBy is required");
        }
        RadiologyReport report = findReportOrThrow(reportId);
        if (!Boolean.TRUE.equals(report.getIsCurrent())) {
            throw new InvalidStateTransitionException(
                "Cannot sign superseded report " + reportId + " (version " + report.getVersion() + ")");
        }
        if (report.getSignedAt() != null) {
            throw new InvalidStateTransitionException("Report " + reportId + " is already signed");
        }

        RadiologyOrder order = orderService.findOrderOrThrow(report.getOrderId());
        if (order.getStatus() != RadiologyOrderStatus.REPORTED) {
            throw new InvalidStateTransitionException(
                "Cannot sign report for order " + order.getId() + " in status " + order.getStatus());
        }

        report.setSignedBy(signedBy);
        report.setSignedAt(LocalDateTime.now());
        report.setReportUrl(archiveSignedReportToMinio(order, report));

        RadiologyReport saved = reportRepository.save(report);
        order.setStatus(RadiologyOrderStatus.SIGNED);
        orderRepository.save(order);

        log.info("Signed radiology report id={}, orderId={}, version={}, signedBy={}",
            saved.getId(), order.getId(), saved.getVersion(), signedBy);
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyReportDto amendReport(Long orderId, RadiologyReportRequest request) {
        RadiologyOrder order = orderService.findOrderOrThrow(orderId);
        if (order.getStatus() != RadiologyOrderStatus.REPORTED
            && order.getStatus() != RadiologyOrderStatus.SIGNED
            && order.getStatus() != RadiologyOrderStatus.RELEASED) {
            throw new InvalidStateTransitionException(
                "Cannot amend report for order " + orderId + " in status " + order.getStatus());
        }

        int nextVersion = reportRepository.findTopByOrderIdOrderByVersionDesc(orderId)
            .map(prev -> prev.getVersion() + 1)
            .orElse(1);

        reportRepository.markPreviousVersionsNotCurrent(orderId);

        RadiologyReport amended = RadiologyReport.builder()
            .orderId(orderId)
            .findings(request.getFindings())
            .impression(request.getImpression())
            .recommendations(request.getRecommendations())
            .imageUrls(request.getImageUrls())
            .dicomStudyUid(request.getDicomStudyUid())
            .version(nextVersion)
            .isCurrent(Boolean.TRUE)
            .reportedBy(request.getReportedBy())
            .reportedAt(LocalDateTime.now())
            .build();

        RadiologyReport saved = reportRepository.save(amended);
        order.setStatus(RadiologyOrderStatus.REPORTED);
        orderRepository.save(order);

        log.info("Amended radiology report id={}, orderId={}, newVersion={}",
            saved.getId(), orderId, nextVersion);
        return mapper.toDto(saved);
    }

    @Transactional
    public RadiologyReportDto releaseReport(Long reportId) {
        RadiologyReport report = findReportOrThrow(reportId);
        if (!Boolean.TRUE.equals(report.getIsCurrent())) {
            throw new InvalidStateTransitionException(
                "Cannot release superseded report " + reportId);
        }
        if (report.getSignedAt() == null) {
            throw new InvalidStateTransitionException(
                "Cannot release unsigned report " + reportId);
        }

        RadiologyOrder order = orderService.findOrderOrThrow(report.getOrderId());
        if (order.getStatus() != RadiologyOrderStatus.SIGNED) {
            throw new InvalidStateTransitionException(
                "Cannot release report for order " + order.getId() + " in status " + order.getStatus());
        }

        order.setStatus(RadiologyOrderStatus.RELEASED);
        orderRepository.save(order);
        testBookingSyncService.onRadiologyOrderCompleted(
                order.getTenantId() != null ? order.getTenantId() : Long.parseLong(com.zaqsa.hospital.shared.security.TenantContext.getCurrentTenant().trim()),
                order.getId());

        eventPublisher.publishReportReleased(order, report);
        log.info("Released radiology report id={}, orderId={}", report.getId(), order.getId());
        return mapper.toDto(report);
    }

    @Transactional(readOnly = true)
    public RadiologyReportDto getCurrentReport(Long orderId) {
        orderService.findOrderOrThrow(orderId);
        RadiologyReport report = reportRepository.findByOrderIdAndIsCurrentTrue(orderId)
            .orElseThrow(() -> new ResourceNotFoundException(
                "No current radiology report found for order: " + orderId));
        return mapper.toDto(report);
    }

    @Transactional(readOnly = true)
    public List<RadiologyReportDto> getReportHistory(Long orderId) {
        orderService.findOrderOrThrow(orderId);
        return reportRepository.findByOrderIdOrderByVersionDesc(orderId)
            .stream()
            .map(mapper::toDto)
            .toList();
    }

    private RadiologyReport findReportOrThrow(Long reportId) {
        RadiologyReport report = reportRepository.findById(reportId)
            .orElseThrow(() -> new ResourceNotFoundException("Radiology report not found: " + reportId));
        orderService.findOrderOrThrow(report.getOrderId());
        return report;
    }

    private String archiveSignedReportToMinio(RadiologyOrder order, RadiologyReport report) {
        try {
            String objectKey = String.format("reports/%d/v%d.json", order.getId(), report.getVersion());
            Map<String, Object> payload = Map.ofEntries(
                Map.entry("orderId", order.getId()),
                Map.entry("accessionNumber", order.getAccessionNumber() != null ? order.getAccessionNumber() : ""),
                Map.entry("patientId", order.getPatientId()),
                Map.entry("modality", order.getModality().name()),
                Map.entry("studyDescription", order.getStudyDescription()),
                Map.entry("version", report.getVersion()),
                Map.entry("findings", report.getFindings() != null ? report.getFindings() : ""),
                Map.entry("impression", report.getImpression() != null ? report.getImpression() : ""),
                Map.entry("recommendations", report.getRecommendations() != null ? report.getRecommendations() : ""),
                Map.entry("signedBy", report.getSignedBy()),
                Map.entry("signedAt", report.getSignedAt().toString())
            );
            byte[] bytes = objectMapper.writeValueAsBytes(payload);
            return minioConfig.uploadObject(minioClient, minioConfig.getRadiologyBucket(), objectKey, bytes, "application/json");
        } catch (Exception ex) {
            log.warn("MinIO archive failed for orderId={}, reportId={}: {}",
                order.getId(), report.getId(), ex.getMessage());
            return null;
        }
    }
}
