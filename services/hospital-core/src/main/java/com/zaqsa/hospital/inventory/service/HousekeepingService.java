package com.zaqsa.hospital.inventory.service;

import com.zaqsa.hospital.inventory.config.TenantContext;
import com.zaqsa.hospital.inventory.dto.HousekeepingTaskCreateDto;
import com.zaqsa.hospital.inventory.dto.HousekeepingTaskDto;
import com.zaqsa.hospital.inventory.entity.HousekeepingTask;
import com.zaqsa.hospital.inventory.exception.BusinessRuleViolationException;
import com.zaqsa.hospital.inventory.exception.ResourceNotFoundException;
import com.zaqsa.hospital.inventory.repository.HousekeepingTaskRepository;
import com.zaqsa.hospital.shared.config.RabbitMQConfig;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class HousekeepingService {

    private final HousekeepingTaskRepository taskRepository;
    private final RabbitMQConfig.SafeRabbitPublisher rabbitPublisher;
    private final TenantGuard tenantGuard;

    @Value("${zaqsa.inventory.rabbitmq.exchange:inventory.events}")
    private String exchangeName;

    @Value("${zaqsa.inventory.rabbitmq.routing-key.bed-released:housekeeping.bed.released}")
    private String bedReleasedRoutingKey;

    public HousekeepingTaskDto createTask(HousekeepingTaskCreateDto dto) {
        tenantGuard.verifyBranchAccess(dto.getBranchId());
        HousekeepingTask task = HousekeepingTask.builder()
                .branchId(dto.getBranchId())
                .location(dto.getLocation())
                .taskType(dto.getTaskType())
                .triggerType(dto.getTriggerType())
                .bedId(dto.getBedId())
                .status(HousekeepingTask.Status.PENDING)
                .build();
        HousekeepingTask saved = taskRepository.save(task);
        log.info("Created housekeeping task id={} location={} bedId={}", saved.getId(), saved.getLocation(), saved.getBedId());
        return toDto(saved);
    }

    public HousekeepingTaskDto assignTask(Long taskId, Long staffId) {
        HousekeepingTask task = findTask(taskId);
        if (task.getStatus() != HousekeepingTask.Status.PENDING) {
            throw new BusinessRuleViolationException("Task must be PENDING to assign. Current status: " + task.getStatus());
        }
        task.setAssignedTo(staffId);
        task.setAssignedAt(LocalDateTime.now());
        task.setStatus(HousekeepingTask.Status.ASSIGNED);
        return toDto(taskRepository.save(task));
    }

    public HousekeepingTaskDto completeCleaning(Long taskId) {
        HousekeepingTask task = findTask(taskId);
        if (task.getStatus() != HousekeepingTask.Status.ASSIGNED && task.getStatus() != HousekeepingTask.Status.IN_PROGRESS) {
            throw new BusinessRuleViolationException("Task must be ASSIGNED or IN_PROGRESS to complete. Current status: " + task.getStatus());
        }
        task.setStatus(HousekeepingTask.Status.COMPLETED);
        task.setCompletedAt(LocalDateTime.now());
        return toDto(taskRepository.save(task));
    }

    public HousekeepingTaskDto inspectTask(Long taskId, Long inspectorId) {
        HousekeepingTask task = findTask(taskId);
        if (task.getStatus() != HousekeepingTask.Status.COMPLETED) {
            throw new BusinessRuleViolationException("Task must be COMPLETED before inspection. Current status: " + task.getStatus());
        }
        task.setInspectedBy(inspectorId);
        task.setInspectedAt(LocalDateTime.now());
        task.setStatus(HousekeepingTask.Status.INSPECTED);
        return toDto(taskRepository.save(task));
    }

    public HousekeepingTaskDto releaseBed(Long taskId) {
        HousekeepingTask task = findTask(taskId);
        if (task.getStatus() != HousekeepingTask.Status.INSPECTED) {
            throw new BusinessRuleViolationException("Task must be INSPECTED before releasing bed. Current status: " + task.getStatus());
        }
        task.setStatus(HousekeepingTask.Status.RELEASED);
        HousekeepingTask saved = taskRepository.save(task);

        Map<String, Object> event = Map.of(
                "tenantId", TenantContext.requireTenantId(),
                "taskId", saved.getId(),
                "branchId", saved.getBranchId(),
                "bedId", saved.getBedId() != null ? saved.getBedId() : 0L,
                "location", saved.getLocation(),
                "releasedAt", LocalDateTime.now().toString()
        );
        rabbitPublisher.publish(exchangeName, bedReleasedRoutingKey, event);
        log.info("Released bed for task id={} bedId={} and published event to {}", saved.getId(), saved.getBedId(), bedReleasedRoutingKey);
        return toDto(saved);
    }

    @Transactional(readOnly = true)
    public List<HousekeepingTaskDto> listTasks(Long branchId, HousekeepingTask.Status status) {
        tenantGuard.verifyBranchAccess(branchId);
        List<HousekeepingTask> tasks = status != null
                ? taskRepository.findByBranchIdAndStatusOrderByCreatedAtDesc(branchId, status)
                : taskRepository.findByBranchIdOrderByCreatedAtDesc(branchId);
        return tasks.stream().map(this::toDto).toList();
    }

    private HousekeepingTask findTask(Long id) {
        HousekeepingTask task = taskRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("HousekeepingTask", id));
        tenantGuard.verifyBranchAccess(task.getBranchId());
        return task;
    }

    private HousekeepingTaskDto toDto(HousekeepingTask t) {
        return HousekeepingTaskDto.builder()
                .id(t.getId())
                .branchId(t.getBranchId())
                .location(t.getLocation())
                .taskType(t.getTaskType())
                .triggerType(t.getTriggerType())
                .status(t.getStatus())
                .assignedTo(t.getAssignedTo())
                .assignedAt(t.getAssignedAt())
                .completedAt(t.getCompletedAt())
                .inspectedBy(t.getInspectedBy())
                .inspectedAt(t.getInspectedAt())
                .bedId(t.getBedId())
                .createdAt(t.getCreatedAt())
                .build();
    }
}
