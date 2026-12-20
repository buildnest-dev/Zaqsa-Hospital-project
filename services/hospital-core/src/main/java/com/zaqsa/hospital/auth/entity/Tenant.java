package com.zaqsa.hospital.auth.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.LocalDateTime;
import java.util.UUID;

@Entity
@Table(name = "tenants")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Tenant {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "uuid", nullable = false, unique = true, columnDefinition = "CHAR(36)")
    @Builder.Default
    private String uuid = UUID.randomUUID().toString();

    @Column(name = "name", nullable = false, length = 200)
    private String name;

    @Column(name = "slug", nullable = false, unique = true, length = 100)
    private String slug;

    @Enumerated(EnumType.STRING)
    @Column(name = "plan", nullable = false, columnDefinition = "ENUM('STARTER','PROFESSIONAL','ENTERPRISE','CUSTOM')")
    @Builder.Default
    private SubscriptionPlan plan = SubscriptionPlan.STARTER;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, columnDefinition = "ENUM('PENDING','ACTIVE','SUSPENDED','TERMINATED')")
    @Builder.Default
    private TenantStatus status = TenantStatus.ACTIVE;

    @Column(name = "contact_email", nullable = false, length = 255)
    private String contactEmail;

    @Column(name = "contact_phone", length = 20)
    private String contactPhone;

    @Column(name = "address", columnDefinition = "TEXT")
    private String address;

    @Column(name = "country_code", nullable = false, columnDefinition = "CHAR(2)")
    @Builder.Default
    private String countryCode = "IN";

    @Column(name = "timezone", nullable = false, length = 50)
    @Builder.Default
    private String timezone = "Asia/Kolkata";

    @Column(name = "queue_mode", nullable = false)
    @Builder.Default
    private Boolean queueMode = false;

    @Column(name = "queue_opening_minutes_before", nullable = false)
    @Builder.Default
    private Integer queueOpeningMinutesBefore = 60;

    @Column(name = "test_booking_daily_capacity", nullable = false)
    @Builder.Default
    private Integer testBookingDailyCapacity = 50;

    @Column(name = "is_demo", nullable = false)
    @Builder.Default
    private Boolean isDemo = false;

    @Column(name = "demo_ignore_session_hours", nullable = false)
    @Builder.Default
    private Boolean demoIgnoreSessionHours = false;

    @Column(name = "tagline", length = 255)
    private String tagline;

    @Column(name = "about_text", columnDefinition = "TEXT")
    private String aboutText;

    @Column(name = "hero_headline", length = 200)
    private String heroHeadline;

    @Column(name = "hero_subline", length = 300)
    private String heroSubline;

    @Column(name = "hero_image_url", length = 500)
    private String heroImageUrl;

    @Column(name = "campus_image_url", length = 500)
    private String campusImageUrl;

    @Column(name = "logo_url", length = 500)
    private String logoUrl;

    @Column(name = "established_year", columnDefinition = "SMALLINT UNSIGNED")
    private Integer establishedYear;

    @Column(name = "facilities_json", columnDefinition = "JSON")
    private String facilitiesJson;

    @Column(name = "emergency_phone", length = 30)
    private String emergencyPhone;

    @Column(name = "booking_phone", length = 30)
    private String bookingPhone;

    @Column(name = "admission_phone", length = 30)
    private String admissionPhone;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    @Column(name = "deleted_at")
    private LocalDateTime deletedAt;

    public enum SubscriptionPlan {
        STARTER, PROFESSIONAL, ENTERPRISE, CUSTOM
    }

    public enum TenantStatus {
        PENDING, ACTIVE, SUSPENDED, TERMINATED
    }
}
