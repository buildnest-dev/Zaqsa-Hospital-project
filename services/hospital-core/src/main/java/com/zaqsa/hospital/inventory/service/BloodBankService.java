package com.zaqsa.hospital.inventory.service;

import com.zaqsa.hospital.inventory.config.TenantContext;
import com.zaqsa.hospital.inventory.dto.*;
import com.zaqsa.hospital.inventory.entity.BloodDonation;
import com.zaqsa.hospital.inventory.entity.BloodGroup;
import com.zaqsa.hospital.inventory.entity.BloodUnit;
import com.zaqsa.hospital.inventory.exception.BusinessRuleViolationException;
import com.zaqsa.hospital.inventory.exception.ResourceNotFoundException;
import com.zaqsa.hospital.inventory.repository.BloodDonationRepository;
import com.zaqsa.hospital.inventory.repository.BloodUnitRepository;
import com.zaqsa.hospital.shared.config.RabbitMQConfig;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class BloodBankService {

    private static final BigDecimal MIN_HEMOGLOBIN = new BigDecimal("12.5");

    private final BloodDonationRepository donationRepository;
    private final BloodUnitRepository unitRepository;
    private final RabbitMQConfig.SafeRabbitPublisher rabbitPublisher;
    private final TenantGuard tenantGuard;

    @Value("${zaqsa.inventory.rabbitmq.exchange:inventory.events}")
    private String exchangeName;

    @Value("${zaqsa.inventory.rabbitmq.routing-key.blood-issued:bloodbank.unit.issued}")
    private String bloodIssuedRoutingKey;

    public BloodDonationDto screenAndCollectDonation(BloodDonationCreateDto dto) {
        tenantGuard.verifyBranchAccess(dto.getBranchId());
        if (dto.getHemoglobin() != null && dto.getHemoglobin().compareTo(MIN_HEMOGLOBIN) < 0) {
            throw new BusinessRuleViolationException("Donor hemoglobin (" + dto.getHemoglobin() + " g/dL) is below minimum threshold of 12.5 g/dL");
        }

        BloodGroup bg = BloodGroup.fromCode(dto.getBloodGroup());
        BloodDonation donation = BloodDonation.builder()
                .branchId(dto.getBranchId())
                .donorName(dto.getDonorName())
                .donorIdNumber(dto.getDonorIdNumber())
                .bloodGroup(bg)
                .donationDate(dto.getDonationDate() != null ? dto.getDonationDate() : LocalDate.now())
                .volumeMl(dto.getVolumeMl() != null ? dto.getVolumeMl() : 450)
                .hemoglobin(dto.getHemoglobin())
                .isVoluntary(dto.getIsVoluntary() == null || dto.getIsVoluntary())
                .status(BloodDonation.Status.COLLECTED)
                .screenedBy(dto.getScreenedBy())
                .build();

        BloodDonation saved = donationRepository.save(donation);
        log.info("Collected blood donation id={} group={} branch={}", saved.getId(), bg.getCode(), saved.getBranchId());
        return toDonationDto(saved);
    }

    public BloodDonationDto recordTestingResult(Long donationId, boolean passed) {
        BloodDonation donation = donationRepository.findById(donationId)
                .orElseThrow(() -> new ResourceNotFoundException("BloodDonation", donationId));
        tenantGuard.verifyBranchAccess(donation.getBranchId());

        if (donation.getStatus() != BloodDonation.Status.COLLECTED && donation.getStatus() != BloodDonation.Status.TESTING) {
            throw new BusinessRuleViolationException("Donation must be COLLECTED or TESTING to record test results. Current: " + donation.getStatus());
        }

        donation.setStatus(passed ? BloodDonation.Status.CLEARED : BloodDonation.Status.QUARANTINED);
        return toDonationDto(donationRepository.save(donation));
    }

    public BloodUnitDto createBloodUnit(BloodUnitCreateDto dto) {
        BloodDonation donation = donationRepository.findById(dto.getDonationId())
                .orElseThrow(() -> new ResourceNotFoundException("BloodDonation", dto.getDonationId()));
        tenantGuard.verifyBranchAccess(donation.getBranchId());

        if (donation.getStatus() != BloodDonation.Status.CLEARED) {
            throw new BusinessRuleViolationException("Blood unit can only be created from a CLEARED donation. Current status: " + donation.getStatus());
        }

        String unitNumber = dto.getUnitNumber() != null && !dto.getUnitNumber().isBlank()
                ? dto.getUnitNumber()
                : "BU-" + LocalDate.now().getYear() + "-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();

        LocalDate collectionDate = donation.getDonationDate();
        LocalDate expiryDate = dto.getExpiryDate() != null
                ? dto.getExpiryDate()
                : defaultExpiry(dto.getComponent(), collectionDate);

        BloodUnit unit = BloodUnit.builder()
                .donationId(donation.getId())
                .branchId(donation.getBranchId())
                .unitNumber(unitNumber)
                .component(dto.getComponent())
                .bloodGroup(donation.getBloodGroup())
                .volumeMl(dto.getVolumeMl() != null ? dto.getVolumeMl() : donation.getVolumeMl())
                .collectionDate(collectionDate)
                .expiryDate(expiryDate)
                .status(BloodUnit.Status.AVAILABLE)
                .build();

        BloodUnit saved = unitRepository.save(unit);
        log.info("Created blood unit id={} unitNumber={} group={} component={}",
                saved.getId(), saved.getUnitNumber(), saved.getBloodGroup().getCode(), saved.getComponent());
        return toUnitDto(saved);
    }

    public BloodUnitDto issueBloodUnit(Long unitId, BloodUnitIssueDto dto) {
        BloodUnit unit = unitRepository.findById(unitId)
                .orElseThrow(() -> new ResourceNotFoundException("BloodUnit", unitId));
        tenantGuard.verifyBranchAccess(unit.getBranchId());

        if (unit.getExpiryDate().isBefore(LocalDate.now())) {
            unit.setStatus(BloodUnit.Status.EXPIRED);
            unitRepository.save(unit);
            throw new BusinessRuleViolationException("Cannot issue expired blood unit " + unit.getUnitNumber() + " (expired on " + unit.getExpiryDate() + ")");
        }

        if (unit.getStatus() != BloodUnit.Status.AVAILABLE && unit.getStatus() != BloodUnit.Status.RESERVED) {
            throw new BusinessRuleViolationException("Blood unit is not available for issue. Current status: " + unit.getStatus());
        }

        BloodGroup recipientGroup = BloodGroup.fromCode(dto.getRecipientBloodGroup());
        if (!isCompatible(unit.getComponent(), unit.getBloodGroup(), recipientGroup)) {
            throw new BusinessRuleViolationException(
                    "Blood group incompatibility: cannot issue " + unit.getBloodGroup().getCode()
                    + " (" + unit.getComponent() + ") to recipient " + recipientGroup.getCode());
        }

        unit.setStatus(BloodUnit.Status.ISSUED);
        unit.setIssuedTo(dto.getPatientId());
        unit.setIssuedAt(LocalDateTime.now());
        BloodUnit saved = unitRepository.save(unit);

        Map<String, Object> event = Map.of(
                "tenantId", TenantContext.requireTenantId(),
                "unitId", saved.getId(),
                "unitNumber", saved.getUnitNumber(),
                "bloodGroup", saved.getBloodGroup().getCode(),
                "component", saved.getComponent().name(),
                "patientId", dto.getPatientId(),
                "issuedAt", saved.getIssuedAt().toString()
        );
        rabbitPublisher.publish(exchangeName, bloodIssuedRoutingKey, event);
        log.info("Issued blood unit={} to patient={}", saved.getUnitNumber(), dto.getPatientId());
        return toUnitDto(saved);
    }

    @Transactional(readOnly = true)
    public List<BloodUnitDto> listAvailableUnits(Long branchId, String bloodGroup) {
        tenantGuard.verifyBranchAccess(branchId);
        if (bloodGroup != null && !bloodGroup.isBlank()) {
            BloodGroup bg = BloodGroup.fromCode(bloodGroup);
            return unitRepository.findByBranchIdAndBloodGroupAndStatusAndExpiryDateAfter(
                    branchId, bg, BloodUnit.Status.AVAILABLE, LocalDate.now().minusDays(1))
                    .stream().map(this::toUnitDto).toList();
        }
        return unitRepository.findByBranchIdAndStatus(branchId, BloodUnit.Status.AVAILABLE)
                .stream().map(this::toUnitDto).toList();
    }

    private LocalDate defaultExpiry(BloodUnit.Component component, LocalDate collectionDate) {
        return switch (component) {
            case PLATELETS -> collectionDate.plusDays(5);
            case WHOLE_BLOOD -> collectionDate.plusDays(35);
            case PACKED_RBC -> collectionDate.plusDays(42);
            case FFP, CRYOPRECIPITATE -> collectionDate.plusYears(1);
        };
    }

    private boolean isCompatible(BloodUnit.Component component, BloodGroup donor, BloodGroup recipient) {
        if (component == BloodUnit.Component.FFP || component == BloodUnit.Component.CRYOPRECIPITATE) {
            // Plasma compatibility: AB is universal plasma donor; O recipient accepts all ABO plasma
            return switch (recipient) {
                case O_POS, O_NEG -> true;
                case A_POS, A_NEG -> Set.of(BloodGroup.A_POS, BloodGroup.A_NEG, BloodGroup.AB_POS, BloodGroup.AB_NEG).contains(donor);
                case B_POS, B_NEG -> Set.of(BloodGroup.B_POS, BloodGroup.B_NEG, BloodGroup.AB_POS, BloodGroup.AB_NEG).contains(donor);
                case AB_POS, AB_NEG -> donor == BloodGroup.AB_POS || donor == BloodGroup.AB_NEG;
            };
        }
        // RBC / Whole Blood / Platelets compatibility
        return switch (donor) {
            case O_NEG -> true;
            case O_POS -> Set.of(BloodGroup.O_POS, BloodGroup.A_POS, BloodGroup.B_POS, BloodGroup.AB_POS).contains(recipient);
            case A_NEG -> Set.of(BloodGroup.A_NEG, BloodGroup.A_POS, BloodGroup.AB_NEG, BloodGroup.AB_POS).contains(recipient);
            case A_POS -> recipient == BloodGroup.A_POS || recipient == BloodGroup.AB_POS;
            case B_NEG -> Set.of(BloodGroup.B_NEG, BloodGroup.B_POS, BloodGroup.AB_NEG, BloodGroup.AB_POS).contains(recipient);
            case B_POS -> recipient == BloodGroup.B_POS || recipient == BloodGroup.AB_POS;
            case AB_NEG -> recipient == BloodGroup.AB_NEG || recipient == BloodGroup.AB_POS;
            case AB_POS -> recipient == BloodGroup.AB_POS;
        };
    }

    private BloodDonationDto toDonationDto(BloodDonation d) {
        return BloodDonationDto.builder()
                .id(d.getId())
                .branchId(d.getBranchId())
                .donorName(d.getDonorName())
                .donorIdNumber(d.getDonorIdNumber())
                .bloodGroup(d.getBloodGroup().getCode())
                .donationDate(d.getDonationDate())
                .volumeMl(d.getVolumeMl())
                .hemoglobin(d.getHemoglobin())
                .isVoluntary(d.getIsVoluntary())
                .status(d.getStatus())
                .screenedBy(d.getScreenedBy())
                .build();
    }

    private BloodUnitDto toUnitDto(BloodUnit u) {
        return BloodUnitDto.builder()
                .id(u.getId())
                .uuid(u.getUuid())
                .donationId(u.getDonationId())
                .branchId(u.getBranchId())
                .unitNumber(u.getUnitNumber())
                .component(u.getComponent())
                .bloodGroup(u.getBloodGroup().getCode())
                .volumeMl(u.getVolumeMl())
                .collectionDate(u.getCollectionDate())
                .expiryDate(u.getExpiryDate())
                .status(u.getStatus())
                .issuedTo(u.getIssuedTo())
                .issuedAt(u.getIssuedAt())
                .build();
    }
}
