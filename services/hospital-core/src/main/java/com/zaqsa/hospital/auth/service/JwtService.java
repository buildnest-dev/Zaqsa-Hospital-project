package com.zaqsa.hospital.auth.service;

import com.zaqsa.hospital.auth.entity.Role;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.shared.config.RedisConfig;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Service
public class JwtService {

    private static final String BLACKLIST_PREFIX = "blacklist:";

    private final SecretKey signingKey;
    private final long accessTokenExpirationMs;
    private final long refreshTokenExpirationMs;
    private final String issuer;
    private final RedisConfig.SafeRedisOperations redisOperations;

    public JwtService(
            @Value("${jwt.secret:}") String secret,
            @Value("${jwt.access-token-expiration-ms:900000}") long accessTokenExpirationMs,
            @Value("${jwt.refresh-token-expiration-ms:604800000}") long refreshTokenExpirationMs,
            @Value("${jwt.issuer:zaqsa-auth-service}") String issuer,
            RedisConfig.SafeRedisOperations redisOperations) {
        byte[] keyBytes = secret != null ? secret.getBytes(StandardCharsets.UTF_8) : new byte[0];
        this.signingKey = keyBytes.length >= 32 ? Keys.hmacShaKeyFor(keyBytes) : null;
        this.accessTokenExpirationMs = accessTokenExpirationMs;
        this.refreshTokenExpirationMs = refreshTokenExpirationMs;
        this.issuer = issuer;
        this.redisOperations = redisOperations;
    }

    public String generateAccessToken(User user) {
        SecretKey key = requireSigningKey();
        Instant now = Instant.now();
        Instant expiry = now.plusMillis(accessTokenExpirationMs);

        List<String> roleSlugs = user.getRoles().stream()
                .map(Role::getSlug)
                .toList();

        Map<String, Object> claims = new HashMap<>();
        claims.put("tenantId", user.getTenantId());
        claims.put("branchId", user.getBranchId());
        claims.put("roles", roleSlugs);
        claims.put("username", user.getUsername());

        return Jwts.builder()
                .subject(String.valueOf(user.getId()))
                .issuer(issuer)
                .claims(claims)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiry))
                .signWith(key)
                .compact();
    }

    /**
     * Short-lived (1 hour) read-only patient portal JWT with no refresh token.
     */
    public String generatePatientAccessToken(Long tenantId, UUID patientId, String uhid) {
        SecretKey key = requireSigningKey();
        Instant now = Instant.now();
        Instant expiry = now.plusSeconds(3600L);

        Map<String, Object> claims = new HashMap<>();
        claims.put("tenantId", tenantId);
        claims.put("patientId", patientId.toString());
        claims.put("uhid", uhid);
        claims.put("roles", List.of("PATIENT"));
        claims.put("tokenType", "PATIENT");

        return Jwts.builder()
                .subject(patientId.toString())
                .issuer(issuer)
                .claims(claims)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiry))
                .signWith(key)
                .compact();
    }

    public Claims parseAndValidateToken(String token) {
        if (isTokenBlacklisted(token)) {
            throw new JwtException("Token has been revoked");
        }
        return Jwts.parser()
                .verifyWith(requireSigningKey())
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }

    public boolean isTokenValid(String token) {
        try {
            parseAndValidateToken(token);
            return true;
        } catch (JwtException | IllegalArgumentException ex) {
            log.debug("Invalid JWT token: {}", ex.getMessage());
            return false;
        }
    }

    public void blacklistToken(String token) {
        if (signingKey == null || token == null || token.isBlank()) {
            return;
        }
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(signingKey)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();

            Instant expiration = claims.getExpiration().toInstant();
            Duration remainingTtl = Duration.between(Instant.now(), expiration);

            if (!remainingTtl.isNegative() && !remainingTtl.isZero()) {
                redisOperations.setWithTtl(BLACKLIST_PREFIX + token, "revoked", remainingTtl);
                log.info("AUDIT: Blacklisted JWT for userId={} with TTL={}s", claims.getSubject(), remainingTtl.getSeconds());
            }
        } catch (JwtException ex) {
            log.debug("Skipping blacklist for already invalid/expired token: {}", ex.getMessage());
        }
    }

    public boolean isTokenBlacklisted(String token) {
        return redisOperations.hasKey(BLACKLIST_PREFIX + token);
    }

    public long getAccessTokenExpirationSeconds() {
        return accessTokenExpirationMs / 1000L;
    }

    public long getRefreshTokenExpirationMs() {
        return refreshTokenExpirationMs;
    }

    private SecretKey requireSigningKey() {
        if (signingKey == null) {
            throw new IllegalStateException("JWT_SECRET must be configured (>= 32 bytes)");
        }
        return signingKey;
    }
}
