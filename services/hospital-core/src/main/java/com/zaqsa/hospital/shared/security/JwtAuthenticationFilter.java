package com.zaqsa.hospital.shared.security;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Unified gateway-grade security filter:
 * 1. Strips client-supplied X-* context headers on every request to prevent spoofing.
 * 2. Blocks debug/docs/actuator endpoints in production (mirroring api-gateway).
 * 3. Validates Bearer JWT & Redis blacklist, populates Spring SecurityContext, and wraps the
 *    request with verified X-User-Id / X-Tenant-Id / X-User-Roles / X-Branch-Id headers.
 * 4. Enforces declarative RBAC rules and tenant subscription feature gates.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final String BEARER_PREFIX = "Bearer ";
    private static final long ENTITLEMENT_TTL_MS = 3_000L;

    private static final List<String> PUBLIC_PATHS = List.of(
            "/auth/login",
            "/auth/refresh",
            "/auth/forgot-password",
            "/auth/reset-password",
            "/public/",
            "/health",
            "/actuator/health"
    );

    private record CachedEntitlement(TenantEntitlementSnapshot snapshot, long fetchedAtMs) {
    }

    private final JwtTokenValidator jwtTokenValidator;
    private final GatewayRbacPolicy rbacPolicy;
    private final TenantEntitlementProvider entitlementProvider;
    private final ObjectMapper objectMapper;

    @Value("${app.env:development}")
    private String appEnv;

    @Value("${ENABLE_SWAGGER:false}")
    private boolean enableSwagger;

    private final Map<Long, CachedEntitlement> entitlementCache = new ConcurrentHashMap<>();

    @Override
    protected void doFilterInternal(
            @NonNull HttpServletRequest rawRequest,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain) throws ServletException, IOException {

        HeaderContextRequestWrapper wrappedRequest = new HeaderContextRequestWrapper(rawRequest);
        String path = normalizePath(rawRequest.getRequestURI());
        String method = rawRequest.getMethod().toUpperCase();

        try {
            if (isProductionDebugBlocked(path)) {
                writeJson(response, HttpServletResponse.SC_FORBIDDEN, Map.of(
                        "error", "Debug/documentation endpoints are disabled in production"
                ));
                return;
            }

            if (isPublicPath(path)) {
                filterChain.doFilter(wrappedRequest, response);
                return;
            }

            String authHeader = rawRequest.getHeader(HttpHeaders.AUTHORIZATION);
            if (authHeader == null || !authHeader.startsWith(BEARER_PREFIX)) {
                writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, Map.of("error", "Missing Authorization header"));
                return;
            }

            String token = authHeader.substring(BEARER_PREFIX.length()).trim();
            if (token.isEmpty()) {
                writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, Map.of("error", "Missing Authorization header"));
                return;
            }

            Claims claims;
            try {
                claims = jwtTokenValidator.parseAndValidateToken(token);
            } catch (JwtException | IllegalArgumentException ex) {
                log.debug("JWT rejected on {}: {}", path, ex.getMessage());
                SecurityContextHolder.clearContext();
                String message = "Token has been revoked".equals(ex.getMessage())
                        ? "Token has been revoked"
                        : "Invalid or expired token";
                writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, Map.of("error", message));
                return;
            }

            String userId = claims.getSubject() != null ? claims.getSubject() : "";
            Long tenantId = jwtTokenValidator.extractLongClaim(claims, "tenantId");
            Long branchId = jwtTokenValidator.extractLongClaim(claims, "branchId");
            List<String> roles = jwtTokenValidator.extractRoles(claims);
            String primaryRole = roles.isEmpty() ? "" : roles.get(0);

            populateSpringSecurity(wrappedRequest, userId, roles);
            populateJwtHeaders(wrappedRequest, userId, tenantId, branchId, roles, primaryRole);

            if (!rbacPolicy.isAuthorized(path, method, roles)) {
                writeJson(response, HttpServletResponse.SC_FORBIDDEN, rbacPolicy.forbiddenBody(method, path, roles));
                return;
            }

            if ((path.startsWith("/auth/superadmin") || path.startsWith("/auth/admin/queue-settings"))
                    && !"GET".equals(method)) {
                entitlementCache.clear();
            }

            TenantEntitlementSnapshot entitlement = resolveEntitlements(tenantId).orElse(null);
            String timezone = entitlement != null && entitlement.timezone() != null
                    ? entitlement.timezone()
                    : "Asia/Kolkata";
            int openingMinutes = entitlement != null ? entitlement.queueOpeningMinutesBefore() : 60;
            boolean demoIgnoreHours = entitlement != null
                    && entitlement.isDemo()
                    && entitlement.demoIgnoreSessionHours();
            boolean demoTenant = entitlement != null && entitlement.isDemo();

            wrappedRequest.setContextHeader(HeaderContextRequestWrapper.X_TENANT_TIMEZONE, timezone);
            wrappedRequest.setContextHeader(HeaderContextRequestWrapper.X_QUEUE_OPENING_MINUTES, String.valueOf(openingMinutes));
            wrappedRequest.setContextHeader(HeaderContextRequestWrapper.X_DEMO_IGNORE_HOURS, String.valueOf(demoIgnoreHours));
            wrappedRequest.setContextHeader(HeaderContextRequestWrapper.X_DEMO_TENANT, String.valueOf(demoTenant));

            TenantContext ctx = new TenantContext(
                    userId,
                    tenantId,
                    branchId,
                    roles,
                    primaryRole,
                    timezone,
                    openingMinutes,
                    demoIgnoreHours,
                    demoTenant
            );
            TenantContext.set(ctx);
            wrappedRequest.setAttribute(TenantContext.REQUEST_ATTRIBUTE, ctx);

            boolean bypassEntitlement = roles.contains("SUPER_ADMIN")
                    || path.startsWith("/auth")
                    || path.startsWith("/health")
                    || path.startsWith("/actuator")
                    || path.startsWith("/metrics");

            if (!bypassEntitlement && entitlement != null) {
                if (entitlement.isSuspended()) {
                    String tenantName = entitlement.tenantName() != null ? entitlement.tenantName() : "Hospital";
                    writeJson(response, HttpServletResponse.SC_FORBIDDEN, Map.of(
                            "error", "Subscription Suspended",
                            "detail", tenantName + " subscription is currently suspended by ZAQSA Super Admin."
                    ));
                    return;
                }

                Optional<String> featureKey = rbacPolicy.resolveRequiredFeature(path);
                if (featureKey.isPresent() && entitlement.isFeatureDisabled(featureKey.get())) {
                    String tenantName = entitlement.tenantName() != null ? entitlement.tenantName() : "this hospital";
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("error", "Module Disabled by Subscription");
                    body.put("featureKey", featureKey.get());
                    body.put("detail", "The " + featureKey.get()
                            + " module is not enabled for " + tenantName + " under its current subscription plan.");
                    writeJson(response, HttpServletResponse.SC_FORBIDDEN, body);
                    return;
                }
            }

            filterChain.doFilter(wrappedRequest, response);
        } finally {
            TenantContext.clear();
        }
    }

    private void populateSpringSecurity(HttpServletRequest request, String userId, List<String> roles) {
        if (SecurityContextHolder.getContext().getAuthentication() != null) {
            return;
        }
        List<SimpleGrantedAuthority> authorities = roles.stream()
                .map(r -> new SimpleGrantedAuthority("ROLE_" + r))
                .toList();
        UsernamePasswordAuthenticationToken auth =
                new UsernamePasswordAuthenticationToken(userId, null, authorities);
        auth.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    private void populateJwtHeaders(
            HeaderContextRequestWrapper wrapper,
            String userId,
            Long tenantId,
            Long branchId,
            List<String> roles,
            String primaryRole) {
        wrapper.setContextHeader(HeaderContextRequestWrapper.X_USER_ID, userId);
        wrapper.setContextHeader(HeaderContextRequestWrapper.X_TENANT_ID, tenantId != null ? String.valueOf(tenantId) : "");
        wrapper.setContextHeader(HeaderContextRequestWrapper.X_USER_ROLE, primaryRole);
        wrapper.setContextHeader(HeaderContextRequestWrapper.X_BRANCH_ID, branchId != null ? String.valueOf(branchId) : "");
        try {
            wrapper.setContextHeader(HeaderContextRequestWrapper.X_USER_ROLES, objectMapper.writeValueAsString(roles));
        } catch (JsonProcessingException ex) {
            wrapper.setContextHeader(HeaderContextRequestWrapper.X_USER_ROLES, "[]");
        }
    }

    private Optional<TenantEntitlementSnapshot> resolveEntitlements(Long tenantId) {
        long resolvedId = tenantId != null ? tenantId : 1L;
        CachedEntitlement cached = entitlementCache.get(resolvedId);
        long now = System.currentTimeMillis();
        if (cached != null && (now - cached.fetchedAtMs()) < ENTITLEMENT_TTL_MS) {
            return Optional.ofNullable(cached.snapshot());
        }
        try {
            Optional<TenantEntitlementSnapshot> loaded = entitlementProvider.findEntitlements(resolvedId);
            loaded.ifPresent(snap -> entitlementCache.put(resolvedId, new CachedEntitlement(snap, now)));
            return loaded;
        } catch (Exception ex) {
            log.warn("Entitlement resolution warning for tenantId={}: {}", resolvedId, ex.getMessage());
            return Optional.empty();
        }
    }

    private boolean isPublicPath(String path) {
        return PUBLIC_PATHS.stream().anyMatch(path::startsWith);
    }

    private boolean isProductionDebugBlocked(String path) {
        if (!"production".equalsIgnoreCase(appEnv) || enableSwagger) {
            return false;
        }
        String p = path.toLowerCase();
        return p.contains("/swagger-ui")
                || p.contains("/v3/api-docs")
                || p.endsWith("/api-docs")
                || p.contains("/api-docs/")
                || p.endsWith("/openapi.json")
                || p.endsWith("/redoc")
                || (p.contains("/actuator") && !p.equals("/actuator/health") && !p.startsWith("/actuator/health/"));
    }

    private String normalizePath(String rawUri) {
        if (rawUri == null || rawUri.isBlank()) {
            return "/";
        }
        String path = rawUri;
        if (path.equals("/api") || path.equals("/api/")) {
            return "/";
        }
        if (path.startsWith("/api/") && !path.startsWith("/api/v1/")) {
            path = path.substring(4);
        }
        if (path.startsWith("/api/v1/radiology") || path.startsWith("/api/v1/hr")) {
            return path.substring("/api/v1".length());
        }
        if (path.startsWith("/api/v1/biomedical-assets")
                || path.startsWith("/api/v1/blood-bank")
                || path.startsWith("/api/v1/cssd")
                || path.startsWith("/api/v1/dietary")
                || path.startsWith("/api/v1/housekeeping")
                || path.startsWith("/api/v1/procurement")) {
            return "/inventory" + path.substring("/api/v1".length());
        }
        return path;
    }

    private void writeJson(HttpServletResponse response, int status, Map<String, Object> body) throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        objectMapper.writeValue(response.getWriter(), body);
    }
}
