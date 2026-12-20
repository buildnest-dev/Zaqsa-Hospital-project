package com.zaqsa.hospital.shared.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.regex.Pattern;

/**
 * Resolves the real client IP safely for public rate limiting.
 *
 * <p>When {@code app.trust-proxy-headers} is {@code false} (direct access / local dev),
 * proxy headers like {@code X-Forwarded-For} are ignored and {@link HttpServletRequest#getRemoteAddr()}
 * is returned so a caller cannot spoof headers to bypass rate limits.
 *
 * <p>When {@code app.trust-proxy-headers} is {@code true} (behind a reverse proxy such as Render
 * or Vercel -> Render), edge-set headers ({@code True-Client-IP}, {@code CF-Connecting-IP}) or the
 * rightmost untrusted hop in {@code X-Forwarded-For} are used—never the leftmost entry, which any
 * client can forge.
 */
@Component
public class ClientIpResolver {

    private static final Pattern SAFE_IP_CHARS = Pattern.compile("^[0-9a-fA-F:.]+$");
    private final boolean trustProxyHeaders;

    public ClientIpResolver(@Value("${app.trust-proxy-headers:false}") boolean trustProxyHeaders) {
        this.trustProxyHeaders = trustProxyHeaders;
    }

    public String resolve(HttpServletRequest req) {
        if (req == null) {
            return "unknown";
        }
        String remoteAddr = normalizeIp(req.getRemoteAddr());
        if (!trustProxyHeaders) {
            return remoteAddr != null ? remoteAddr : "unknown";
        }

        // Render/Cloudflare overwrite these at TLS termination, so direct callers cannot spoof them
        String trueClient = normalizeIp(req.getHeader("True-Client-IP"));
        if (trueClient != null && isPublicIp(trueClient)) {
            return trueClient;
        }
        String cfIp = normalizeIp(req.getHeader("CF-Connecting-IP"));
        if (cfIp != null && isPublicIp(cfIp)) {
            return cfIp;
        }

        // Walk X-Forwarded-For from right to left so client-prepended entries on the left are ignored
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String[] parts = xff.split(",");
            for (int i = parts.length - 1; i >= 0; i--) {
                String candidate = normalizeIp(parts[i]);
                if (candidate != null && isPublicIp(candidate)) {
                    return candidate;
                }
            }
            for (int i = parts.length - 1; i >= 0; i--) {
                String candidate = normalizeIp(parts[i]);
                if (candidate != null) {
                    return candidate;
                }
            }
        }

        String xReal = normalizeIp(req.getHeader("X-Real-IP"));
        if (xReal != null) {
            return xReal;
        }
        return remoteAddr != null ? remoteAddr : "unknown";
    }

    private String normalizeIp(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 64) return null;
        if (trimmed.startsWith("[") && trimmed.contains("]")) {
            trimmed = trimmed.substring(1, trimmed.indexOf(']'));
        }
        int zoneIdx = trimmed.indexOf('%');
        if (zoneIdx > 0) {
            trimmed = trimmed.substring(0, zoneIdx);
        }
        if (!SAFE_IP_CHARS.matcher(trimmed).matches()) {
            return null;
        }
        return trimmed;
    }

    private boolean isPublicIp(String ip) {
        try {
            InetAddress addr = InetAddress.getByName(ip);
            return !addr.isAnyLocalAddress()
                    && !addr.isLoopbackAddress()
                    && !addr.isLinkLocalAddress()
                    && !addr.isSiteLocalAddress();
        } catch (UnknownHostException ex) {
            return false;
        }
    }
}
