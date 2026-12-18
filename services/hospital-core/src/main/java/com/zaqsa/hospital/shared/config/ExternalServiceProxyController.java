package com.zaqsa.hospital.shared.config;

import com.zaqsa.hospital.shared.security.TenantGuard;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.net.URI;
import java.util.List;

/**
 * Forwards authenticated requests for non-Java companion services (ai-service,
 * report-service, notification-service) after JwtAuthenticationFilter validates
 * JWT, RBAC, and subscription entitlements.
 */
@Slf4j
@RestController
public class ExternalServiceProxyController {

    private static final List<String> FORWARDED_HEADERS = List.of(
            "X-User-Id",
            "X-Tenant-Id",
            "X-User-Roles",
            "X-Branch-Id",
            "X-Tenant-Timezone",
            HttpHeaders.AUTHORIZATION,
            HttpHeaders.ACCEPT
    );

    private final RestClient restClient;
    private final String aiServiceUrl;
    private final String reportServiceUrl;
    private final String notificationServiceUrl;
    private final TenantGuard tenantGuard;

    public ExternalServiceProxyController(
            @Value("${hospital.external.ai-service-url:http://ai-service:8093}") String aiServiceUrl,
            @Value("${hospital.external.report-service-url:}") String reportServiceUrl,
            @Value("${hospital.external.notification-service-url:http://notification-service:8092}") String notificationServiceUrl,
            TenantGuard tenantGuard) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(90_000);
        requestFactory.setReadTimeout(90_000);
        this.restClient = RestClient.builder().requestFactory(requestFactory).build();
        this.aiServiceUrl = trimTrailingSlash(aiServiceUrl);
        this.reportServiceUrl = trimTrailingSlash(reportServiceUrl);
        this.notificationServiceUrl = trimTrailingSlash(notificationServiceUrl);
        this.tenantGuard = tenantGuard;
    }

    @RequestMapping({"/ai", "/ai/**"})
    public ResponseEntity<byte[]> proxyAi(HttpServletRequest request, @RequestBody(required = false) byte[] body) {
        return forward(aiServiceUrl, stripApiPrefix(request.getRequestURI()), request, body, "ai-service");
    }

    @RequestMapping({"/reports", "/reports/**"})
    public ResponseEntity<byte[]> proxyReports(HttpServletRequest request, @RequestBody(required = false) byte[] body) {
        return forward(reportServiceUrl, stripApiPrefix(request.getRequestURI()), request, body, "report-service");
    }

    @RequestMapping({"/notifications", "/notifications/**"})
    public ResponseEntity<byte[]> proxyNotifications(HttpServletRequest request, @RequestBody(required = false) byte[] body) {
        String path = stripApiPrefix(request.getRequestURI());
        if (path.startsWith("/notifications")) {
            path = path.substring("/notifications".length());
            if (path.isEmpty()) {
                path = "/";
            }
        }
        return forward(notificationServiceUrl, path, request, body, "notification-service");
    }

    private ResponseEntity<byte[]> forward(
            String baseUrl,
            String targetPath,
            HttpServletRequest request,
            byte[] body,
            String serviceName) {

        if (baseUrl == null || baseUrl.isBlank()) {
            String errorJson = "{\"error\":\"" + serviceName + " URL is not configured\"}";
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(errorJson.getBytes());
        }

        validateScopeParams(request);

        String query = request.getQueryString();
        String targetUrl = baseUrl + targetPath + (query != null && !query.isBlank() ? "?" + query : "");
        HttpMethod method = HttpMethod.valueOf(request.getMethod().toUpperCase());

        try {
            RestClient.RequestBodySpec spec = restClient
                    .method(method)
                    .uri(URI.create(targetUrl))
                    .headers(headers -> {
                        for (String name : FORWARDED_HEADERS) {
                            String value = request.getHeader(name);
                            if (value != null && !value.isBlank()) {
                                headers.set(name, value);
                            }
                        }
                        if (request.getContentType() != null) {
                            headers.set(HttpHeaders.CONTENT_TYPE, request.getContentType());
                        }
                    });

            if (body != null && body.length > 0 && method != HttpMethod.GET && method != HttpMethod.HEAD) {
                spec.body(body);
            }

            ResponseEntity<byte[]> upstream = spec.exchange((req, res) -> {
                HttpHeaders responseHeaders = new HttpHeaders();
                MediaType contentType = res.getHeaders().getContentType();
                if (contentType != null) {
                    responseHeaders.setContentType(contentType);
                }
                String contentDisposition = res.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION);
                if (contentDisposition != null) {
                    responseHeaders.set(HttpHeaders.CONTENT_DISPOSITION, contentDisposition);
                }
                byte[] bytes = res.getBody().readAllBytes();
                return ResponseEntity.status(res.getStatusCode()).headers(responseHeaders).body(bytes);
            });
            return upstream != null
                    ? upstream
                    : ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        } catch (RestClientException ex) {
            log.warn("Upstream {} unavailable at {}: {}", serviceName, targetUrl, ex.getMessage());
            String errorJson = "{\"error\":\"" + serviceName + " is unavailable\"}";
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(errorJson.getBytes());
        }
    }

    private void validateScopeParams(HttpServletRequest request) {
        for (String param : List.of("tenant_id", "tenantId")) {
            Long parsed = parseOptionalLong(request.getParameter(param), param);
            if (parsed != null) {
                tenantGuard.resolveTenantId(parsed);
            }
        }
        for (String param : List.of("branch_id", "branchId")) {
            Long parsed = parseOptionalLong(request.getParameter(param), param);
            if (parsed != null) {
                tenantGuard.verifyBranchAccess(parsed);
            }
        }
    }

    private Long parseOptionalLong(String raw, String name) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid numeric value for " + name);
        }
    }

    private String stripApiPrefix(String uri) {
        if (uri == null || uri.isBlank()) {
            return "/";
        }
        return uri.startsWith("/api/") ? uri.substring(4) : uri;
    }

    private String trimTrailingSlash(String url) {
        return url != null && url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
