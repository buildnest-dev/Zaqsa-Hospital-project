package com.zaqsa.hospital.inventory.service;

import com.zaqsa.hospital.inventory.dto.BiomedicalAssetCreateDto;
import com.zaqsa.hospital.inventory.dto.BiomedicalAssetDto;
import com.zaqsa.hospital.inventory.entity.BiomedicalAsset;
import com.zaqsa.hospital.inventory.exception.BusinessRuleViolationException;
import com.zaqsa.hospital.inventory.exception.ResourceNotFoundException;
import com.zaqsa.hospital.inventory.repository.BiomedicalAssetRepository;
import com.zaqsa.hospital.shared.security.TenantGuard;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class BiomedicalAssetService {

    private final BiomedicalAssetRepository assetRepository;
    private final TenantGuard tenantGuard;

    public BiomedicalAssetDto registerAsset(BiomedicalAssetCreateDto dto) {
        tenantGuard.verifyBranchAccess(dto.getBranchId());
        assetRepository.findByBranchIdAndAssetCode(dto.getBranchId(), dto.getAssetCode())
                .ifPresent(existing -> {
                    throw new BusinessRuleViolationException("Asset code already exists in branch: " + dto.getAssetCode());
                });

        BiomedicalAsset asset = BiomedicalAsset.builder()
                .branchId(dto.getBranchId())
                .assetName(dto.getAssetName())
                .assetCode(dto.getAssetCode())
                .make(dto.getMake())
                .model(dto.getModel())
                .serialNumber(dto.getSerialNumber())
                .location(dto.getLocation())
                .purchaseDate(dto.getPurchaseDate())
                .amcExpiry(dto.getAmcExpiry())
                .lastCalibrated(dto.getLastCalibrated())
                .nextCalibration(dto.getNextCalibration())
                .status(BiomedicalAsset.Status.OPERATIONAL)
                .build();

        BiomedicalAsset saved = assetRepository.save(asset);
        log.info("Registered biomedical asset id={} code={}", saved.getId(), saved.getAssetCode());
        return toDto(saved);
    }

    public BiomedicalAssetDto scheduleMaintenance(Long assetId, LocalDate nextCalibration) {
        BiomedicalAsset asset = findAsset(assetId);
        if (asset.getStatus() == BiomedicalAsset.Status.CONDEMNED) {
            throw new BusinessRuleViolationException("Cannot schedule maintenance for a CONDEMNED asset");
        }
        asset.setStatus(BiomedicalAsset.Status.UNDER_MAINTENANCE);
        if (nextCalibration != null) {
            asset.setNextCalibration(nextCalibration);
        }
        return toDto(assetRepository.save(asset));
    }

    public BiomedicalAssetDto quarantineAsset(Long assetId, boolean condemn) {
        BiomedicalAsset asset = findAsset(assetId);
        asset.setStatus(condemn ? BiomedicalAsset.Status.CONDEMNED : BiomedicalAsset.Status.UNDER_MAINTENANCE);
        return toDto(assetRepository.save(asset));
    }

    public BiomedicalAssetDto releaseAsset(Long assetId, LocalDate calibratedDate, LocalDate nextCalibration) {
        BiomedicalAsset asset = findAsset(assetId);
        if (asset.getStatus() == BiomedicalAsset.Status.CONDEMNED) {
            throw new BusinessRuleViolationException("CONDEMNED asset cannot be released back to OPERATIONAL");
        }
        asset.setStatus(BiomedicalAsset.Status.OPERATIONAL);
        asset.setLastCalibrated(calibratedDate != null ? calibratedDate : LocalDate.now());
        if (nextCalibration != null) {
            asset.setNextCalibration(nextCalibration);
        }
        return toDto(assetRepository.save(asset));
    }

    @Transactional(readOnly = true)
    public List<BiomedicalAssetDto> listAssets(Long branchId, BiomedicalAsset.Status status) {
        tenantGuard.verifyBranchAccess(branchId);
        List<BiomedicalAsset> assets = status != null
                ? assetRepository.findByBranchIdAndStatus(branchId, status)
                : assetRepository.findByBranchIdOrderByAssetNameAsc(branchId);
        return assets.stream().map(this::toDto).toList();
    }

    private BiomedicalAsset findAsset(Long id) {
        BiomedicalAsset asset = assetRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("BiomedicalAsset", id));
        tenantGuard.verifyBranchAccess(asset.getBranchId());
        return asset;
    }

    private BiomedicalAssetDto toDto(BiomedicalAsset a) {
        return BiomedicalAssetDto.builder()
                .id(a.getId())
                .uuid(a.getUuid())
                .branchId(a.getBranchId())
                .assetName(a.getAssetName())
                .assetCode(a.getAssetCode())
                .make(a.getMake())
                .model(a.getModel())
                .serialNumber(a.getSerialNumber())
                .location(a.getLocation())
                .purchaseDate(a.getPurchaseDate())
                .amcExpiry(a.getAmcExpiry())
                .status(a.getStatus())
                .lastCalibrated(a.getLastCalibrated())
                .nextCalibration(a.getNextCalibration())
                .build();
    }
}
