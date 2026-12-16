package com.zaqsa.hospital.shared.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;

/**
 * Redis integration helper with graceful fallback when Redis is unreachable or disabled.
 */
@Configuration
public class RedisConfig {

    @Slf4j
    @Component
    public static class SafeRedisOperations {

        private static final long FAILURE_BACKOFF_MS = 60_000L;

        private final ObjectProvider<StringRedisTemplate> redisTemplateProvider;
        private final boolean configured;
        private volatile long retryAfterEpochMs = 0L;

        public SafeRedisOperations(ObjectProvider<StringRedisTemplate> redisTemplateProvider, Environment env) {
            this.redisTemplateProvider = redisTemplateProvider;
            this.configured = isRedisConfigured(env);
            if (!this.configured) {
                log.info("Redis is not configured (set REDIS_HOST or REDIS_ENABLED=true to enable); skipping Redis lookups.");
            }
        }

        private static boolean isRedisConfigured(Environment env) {
            if ("true".equalsIgnoreCase(env.getProperty("REDIS_ENABLED", ""))) {
                return true;
            }
            return hasNonBlank(env.getProperty("REDIS_HOST"))
                    || hasNonBlank(env.getProperty("SPRING_DATA_REDIS_HOST"))
                    || hasNonBlank(env.getProperty("REDIS_URL"));
        }

        private static boolean hasNonBlank(String value) {
            return value != null && !value.isBlank();
        }

        private StringRedisTemplate activeTemplate() {
            if (!configured || System.currentTimeMillis() < retryAfterEpochMs) {
                return null;
            }
            return redisTemplateProvider.getIfAvailable();
        }

        private void tripBackoff(String op, String key, DataAccessException ex) {
            retryAfterEpochMs = System.currentTimeMillis() + FAILURE_BACKOFF_MS;
            log.warn("Redis unavailable during {}({}); pausing Redis calls for 60s: {}", op, key, ex.getMessage());
        }

        public boolean hasKey(String key) {
            StringRedisTemplate template = activeTemplate();
            if (template == null) {
                return false;
            }
            try {
                return Boolean.TRUE.equals(template.hasKey(key));
            } catch (DataAccessException ex) {
                tripBackoff("hasKey", key, ex);
                return false;
            }
        }

        public void setWithTtl(String key, String value, Duration ttl) {
            StringRedisTemplate template = activeTemplate();
            if (template == null) {
                return;
            }
            try {
                template.opsForValue().set(key, value, ttl);
            } catch (DataAccessException ex) {
                tripBackoff("setWithTtl", key, ex);
            }
        }

        public String get(String key) {
            StringRedisTemplate template = activeTemplate();
            if (template == null) {
                return null;
            }
            try {
                return template.opsForValue().get(key);
            } catch (DataAccessException ex) {
                tripBackoff("get", key, ex);
                return null;
            }
        }

        public long incrWithTtl(String key, Duration ttl) {
            StringRedisTemplate template = activeTemplate();
            if (template == null) {
                return 0L;
            }
            try {
                Long val = template.opsForValue().increment(key);
                if (val != null && val == 1L && ttl != null) {
                    template.expire(key, ttl);
                }
                return val != null ? val : 0L;
            } catch (DataAccessException ex) {
                tripBackoff("incrWithTtl", key, ex);
                return 0L;
            }
        }

        public void delete(String key) {
            StringRedisTemplate template = activeTemplate();
            if (template == null) {
                return;
            }
            try {
                template.delete(key);
            } catch (DataAccessException ex) {
                tripBackoff("delete", key, ex);
            }
        }
    }
}
