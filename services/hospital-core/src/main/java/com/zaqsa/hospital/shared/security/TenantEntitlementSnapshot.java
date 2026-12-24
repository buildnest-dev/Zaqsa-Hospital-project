package com.zaqsa.hospital.shared.security;

import java.util.Collections;
import java.util.Map;

/**
 * Subscription and operational entitlement snapshot resolved per tenant.
 */
public record TenantEntitlementSnapshot(
        Long tenantId,
        String tenantName,
        String tenantStatus,
        String subscriptionStatus,
        String timezone,
        int queueOpeningMinutesBefore,
        boolean isDemo,
        boolean demoIgnoreSessionHours,
        Map<String, Boolean> featureMap
) {
    public TenantEntitlementSnapshot {
        featureMap = featureMap == null ? Collections.emptyMap() : Map.copyOf(featureMap);
    }

    public boolean isSuspended() {
        return "SUSPENDED".equalsIgnoreCase(tenantStatus)
                || "SUSPENDED".equalsIgnoreCase(subscriptionStatus);
    }

    public boolean isFeatureDisabled(String featureKey) {
        if (featureKey == null || featureKey.isBlank()) {
            return true;
        }
        if (featureMap.isEmpty()) {
            return false;
        }
        return !Boolean.TRUE.equals(featureMap.get(featureKey));
    }
}
