package com.zaqsa.hospital.ambulance.service;

import com.zaqsa.hospital.ambulance.dto.AmbulanceDtos.*;
import com.zaqsa.hospital.ambulance.entity.Ambulance;
import com.zaqsa.hospital.ambulance.entity.AmbulanceTrip;
import com.zaqsa.hospital.ambulance.repository.AmbulanceRepository;
import com.zaqsa.hospital.ambulance.repository.AmbulanceTripRepository;
import com.zaqsa.hospital.auth.entity.Branch;
import com.zaqsa.hospital.auth.entity.Tenant;
import com.zaqsa.hospital.auth.entity.User;
import com.zaqsa.hospital.auth.repository.BranchRepository;
import com.zaqsa.hospital.auth.repository.TenantRepository;
import com.zaqsa.hospital.auth.repository.UserRepository;
import com.zaqsa.hospital.auth.service.SubscriptionService;
import com.zaqsa.hospital.publicportal.PublicPortalService;
import com.zaqsa.hospital.shared.exception.HospitalDomainException;
import com.zaqsa.hospital.shared.security.ClientIpResolver;
import com.zaqsa.hospital.shared.security.TenantContext;
import com.zaqsa.hospital.shared.security.TenantGuard;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
@RequiredArgsConstructor
public class AmbulanceService {

    private static final SecureRandom RNG = new SecureRandom();
    private static final String REF_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private record CategoryTemplate(
            String category,
            String vehicleType,
            String title,
            String description,
            List<String> features
    ) {}

    private static final List<CategoryTemplate> CATEGORY_TEMPLATES = List.of(
            new CategoryTemplate(
                    "ICU",
                    "ALS",
                    "ICU Ambulance (Advanced Life Support)",
                    "Mobile intensive care unit with transport ventilator, multipara monitor, defibrillator & oxygen.",
                    List.of("Transport Ventilator", "Multipara ECG Monitor", "Defibrillator & Suction", "Trained Paramedic + AC")
            ),
            new CategoryTemplate(
                    "AC",
                    "BLS",
                    "AC Ambulance (Air-Conditioned BLS)",
                    "Climate-controlled ambulance with central oxygen cylinder, stretcher & trauma first-aid kit.",
                    List.of("Air Conditioned Cabin", "Medical Oxygen Supply", "Hydraulic Stretcher", "First-Aid & Splints")
            ),
            new CategoryTemplate(
                    "NON_AC",
                    "BLS",
                    "Non-AC Standard Ambulance",
                    "Rapid standard patient transport ambulance with stretcher, oxygen backup & basic emergency kit.",
                    List.of("Rapid Dispatch", "Collapsible Stretcher", "Portable Oxygen Cylinder", "Basic Trauma Kit")
            ),
            new CategoryTemplate(
                    "NEONATAL",
                    "NEONATAL",
                    "Neonatal / NICU Ambulance",
                    "Specialized newborn & pediatric emergency transport with transport incubator and neonatal oxygen.",
                    List.of("Transport Incubator", "Neonatal CPAP / Oxygen", "AC Temperature Control", "Pediatric Monitor")
            )
    );

    private static final Map<String, CategoryTemplate> TEMPLATE_BY_CAT = CATEGORY_TEMPLATES.stream()
            .collect(LinkedHashMap::new, (m, t) -> m.put(t.category(), t), Map::putAll);

    private static final Map<String, Set<String>> ALLOWED_TRIP_TRANSITIONS = Map.of(
            "DISPATCHED", Set.of("AT_PICKUP", "EN_ROUTE", "CANCELLED"),
            "AT_PICKUP", Set.of("EN_ROUTE", "COMPLETED", "CANCELLED"),
            "EN_ROUTE", Set.of("COMPLETED", "CANCELLED")
    );

    private final AmbulanceRepository ambulanceRepository;
    private final AmbulanceTripRepository tripRepository;
    private final TenantRepository tenantRepository;
    private final BranchRepository branchRepository;
    private final UserRepository userRepository;
    private final SubscriptionService subscriptionService;
    private final PublicPortalService publicPortalService;
    private final ClientIpResolver clientIpResolver;
    private final TenantGuard tenantGuard;
    private final AmbulanceRateLimitConfig rateLimitConfig;

    private final Map<String, Deque<java.time.Instant>> phoneRateBuckets = new ConcurrentHashMap<>();
    private final Map<String, Deque<java.time.Instant>> ipRateBuckets = new ConcurrentHashMap<>();

    // ── Public Portal Flows ──────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public PublicAmbulanceOptionsResponse getPublicOptions(HttpServletRequest req, String slugParam) {
        Long tenantId = publicPortalService.resolvePublicTenantId(req, slugParam, null);
        Tenant tenant = requireActivePublicTenant(tenantId);
        List<Branch> branches = branchRepository.findAllByTenantIdOrderByNameAsc(tenantId);
        Branch primaryBranch = branches.stream().filter(b -> !Boolean.FALSE.equals(b.getIsActive())).findFirst().orElse(null);

        List<Ambulance> fleet = ambulanceRepository.findAllByTenantIdAndIsActiveTrueOrderByIdAsc(tenantId);
        Map<String, List<Ambulance>> byCategory = new LinkedHashMap<>();
        for (Ambulance a : fleet) {
            String cat = normalizeCategory(a.getAmbulanceCategory(), a.getVehicleType());
            byCategory.computeIfAbsent(cat, k -> new ArrayList<>()).add(a);
        }

        List<AmbulanceOptionDto> options = new ArrayList<>();
        for (CategoryTemplate tpl : CATEGORY_TEMPLATES) {
            List<Ambulance> matching = byCategory.getOrDefault(tpl.category(), List.of());
            if ("NEONATAL".equals(tpl.category()) && matching.isEmpty()) {
                continue;
            }
            long total = matching.size();
            long avail = matching.stream().filter(a -> "AVAILABLE".equalsIgnoreCase(a.getStatus())).count();
            // Return fares ONLY if the hospital explicitly configured them on its fleet rows
            BigDecimal baseFare = matching.stream()
                    .map(Ambulance::getBaseFare)
                    .filter(f -> f != null && f.compareTo(BigDecimal.ZERO) > 0)
                    .findFirst()
                    .orElse(null);
            BigDecimal perKm = matching.stream()
                    .map(Ambulance::getPerKmRate)
                    .filter(r -> r != null && r.compareTo(BigDecimal.ZERO) > 0)
                    .findFirst()
                    .orElse(null);

            List<String> features = tpl.features();
            String customFeatures = matching.stream().map(Ambulance::getFeaturesSummary)
                    .filter(s -> s != null && !s.isBlank()).findFirst().orElse(null);
            if (customFeatures != null) {
                features = Arrays.stream(customFeatures.split("[,;|]"))
                        .map(String::trim)
                        .filter(s -> !s.isEmpty())
                        .toList();
            }
            options.add(new AmbulanceOptionDto(
                    tpl.category(),
                    tpl.title(),
                    tpl.description(),
                    features,
                    baseFare,
                    perKm,
                    total,
                    avail,
                    avail > 0 || total == 0
            ));
        }

        String emergencyPhone = resolveEmergencyPhone(tenant, primaryBranch);
        String hospitalAddr = primaryBranch != null && primaryBranch.getAddress() != null && !primaryBranch.getAddress().isBlank()
                ? primaryBranch.getAddress()
                : (tenant.getAddress() != null ? tenant.getAddress() : tenant.getName());

        return new PublicAmbulanceOptionsResponse(
                tenant.getSlug(),
                tenant.getName(),
                hospitalAddr,
                emergencyPhone,
                isDemoHospital(tenant),
                null,
                null,
                options
        );
    }

    @Transactional
    public PublicAmbulanceTrackDto bookPublicAmbulance(HttpServletRequest req, String slugParam, PublicAmbulanceBookRequest body) {
        if (body == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Booking details are required");
        }
        Long tenantId = publicPortalService.resolvePublicTenantId(req, slugParam, null);
        Tenant tenant = requireActivePublicTenant(tenantId);
        Branch primaryBranch = branchRepository.findAllByTenantIdOrderByNameAsc(tenantId).stream()
                .filter(b -> !Boolean.FALSE.equals(b.getIsActive()))
                .findFirst()
                .orElse(null);
        String emergencyPhone = resolveEmergencyPhone(tenant, primaryBranch);

        String category = normalizeCategory(body.category(), null);
        if (!TEMPLATE_BY_CAT.containsKey(category)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Category", "Choose ICU, AC, NON_AC, or NEONATAL ambulance");
        }
        String callerName = cleanText(body.callerName(), 150);
        if (callerName == null || callerName.length() < 2) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Name", "Patient or caller name is required");
        }
        String rawPhone = cleanText(body.callerPhone(), 30);
        String last10 = extractLast10Digits(rawPhone);
        if (last10 == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Phone", "Enter a valid 10-digit mobile number");
        }
        String pickupAddress = cleanText(body.pickupAddress(), 500);
        if (pickupAddress == null || pickupAddress.length() < 4) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Pickup", "Pickup address or landmark is required");
        }

        enforcePublicRateLimit(tenantId, last10, clientIpResolver.resolve(req), emergencyPhone);

        String defaultDest = primaryBranch != null && primaryBranch.getAddress() != null && !primaryBranch.getAddress().isBlank()
                ? tenant.getName() + " — " + primaryBranch.getAddress()
                : tenant.getName();
        String destination = Optional.ofNullable(cleanText(body.destination(), 500)).orElse(defaultDest);

        // Only store real GPS coordinates if explicitly provided (never fabricated offsets)
        BigDecimal pickLat = validLatOrNull(body.pickupLat());
        BigDecimal pickLng = validLngOrNull(body.pickupLng());
        if (pickLat == null || pickLng == null) {
            pickLat = null;
            pickLng = null;
        }
        BigDecimal destLat = validLatOrNull(body.destinationLat());
        BigDecimal destLng = validLngOrNull(body.destinationLng());
        if (destLat == null || destLng == null) {
            destLat = null;
            destLng = null;
        }

        String ref = generateUniqueRef(tenantId);
        AmbulanceTrip trip = AmbulanceTrip.builder()
                .tenantId(tenantId)
                .branchId(primaryBranch != null ? primaryBranch.getId() : null)
                .bookingReference(ref)
                .requestedCategory(category)
                .callerName(callerName)
                .callerPhone(rawPhone)
                .patientUhid(cleanText(body.patientUhid(), 40))
                .pickupAddress(pickupAddress)
                .destination(destination)
                .emergencyNotes(cleanText(body.emergencyNotes(), 500))
                .pickupLat(pickLat)
                .pickupLng(pickLng)
                .destinationLat(destLat)
                .destinationLng(destLng)
                .tripType("EMERGENCY_PICKUP")
                .status("REQUESTED")
                .requestedAt(LocalDateTime.now())
                .build();

        AmbulanceTrip saved = tripRepository.save(trip);
        return toPublicTrackDto(saved, null, tenant, primaryBranch);
    }

    @Transactional(readOnly = true)
    public PublicAmbulanceTrackDto trackPublicAmbulance(HttpServletRequest req, String slugParam, String ref, String phone) {
        Long tenantId = publicPortalService.resolvePublicTenantId(req, slugParam, null);
        Tenant tenant = requireActivePublicTenant(tenantId);

        String cleanRef = cleanText(ref, 24);
        String phone10 = extractLast10Digits(phone);
        if (cleanRef == null || phone10 == null) {
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance booking not found");
        }

        AmbulanceTrip trip = tripRepository.findByTenantIdAndBookingReferenceIgnoreCase(tenantId, cleanRef)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance booking not found"));

        String stored10 = extractLast10Digits(trip.getCallerPhone());
        if (stored10 == null || !stored10.equals(phone10)) {
            throw new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance booking not found");
        }

        Ambulance assigned = trip.getAmbulanceId() != null
                ? ambulanceRepository.findByIdAndTenantId(trip.getAmbulanceId(), tenantId).orElse(null)
                : null;
        Branch primaryBranch = branchRepository.findAllByTenantIdOrderByNameAsc(tenantId).stream()
                .filter(b -> !Boolean.FALSE.equals(b.getIsActive()))
                .findFirst()
                .orElse(null);

        return toPublicTrackDto(trip, assigned, tenant, primaryBranch);
    }

    // ── Staff & Driver Flows ─────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public List<AmbulanceVehicleDto> listFleet() {
        Long tenantId = tenantGuard.currentTenantId();
        return ambulanceRepository.findAllByTenantIdOrderByIdAsc(tenantId).stream()
                .map(this::toVehicleDto)
                .toList();
    }

    @Transactional
    public AmbulanceVehicleDto createAmbulance(AmbulanceCreateRequest req) {
        Long tenantId = tenantGuard.currentTenantId();
        if (req == null || cleanText(req.registrationNumber(), 20) == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Bad Request", "Vehicle registration number is required");
        }
        String reg = cleanText(req.registrationNumber(), 20).toUpperCase(Locale.ROOT);
        if (ambulanceRepository.existsByRegistrationNumberIgnoreCase(reg)) {
            throw new HospitalDomainException(HttpStatus.CONFLICT, "Duplicate Vehicle", "Registration number already exists: " + reg);
        }

        Long branchId = req.branchId();
        if (branchId != null) {
            tenantGuard.verifyBranchAccess(branchId);
        } else {
            branchId = branchRepository.findAllByTenantIdOrderByNameAsc(tenantId).stream()
                    .map(Branch::getId)
                    .findFirst()
                    .orElseThrow(() -> new HospitalDomainException(HttpStatus.BAD_REQUEST, "No Branch", "Hospital has no active branch"));
        }

        String category = normalizeCategory(req.category(), null);
        CategoryTemplate tpl = TEMPLATE_BY_CAT.getOrDefault(category, CATEGORY_TEMPLATES.get(2));

        Ambulance amb = Ambulance.builder()
                .tenantId(tenantId)
                .branchId(branchId)
                .registrationNumber(reg)
                .vehicleType(tpl.vehicleType())
                .ambulanceCategory(category)
                .displayName(Optional.ofNullable(cleanText(req.displayName(), 120)).orElse(tpl.title()))
                .featuresSummary(Optional.ofNullable(cleanText(req.featuresSummary(), 255)).orElse(String.join(", ", tpl.features())))
                .contactPhone(cleanText(req.contactPhone(), 30))
                .baseFare(req.baseFare())
                .perKmRate(req.perKmRate())
                .status("AVAILABLE")
                .isActive(true)
                .build();

        return toVehicleDto(ambulanceRepository.save(amb));
    }

    @Transactional
    public AmbulanceVehicleDto updateVehicleStatus(Long id, AmbulanceStatusUpdateRequest req) {
        Long tenantId = tenantGuard.currentTenantId();
        Ambulance amb = ambulanceRepository.findByIdAndTenantId(id, tenantId)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance not found"));
        String nextStatus = req != null && req.status() != null ? req.status().trim().toUpperCase(Locale.ROOT) : "";
        if (!Set.of("AVAILABLE", "ON_TRIP", "MAINTENANCE", "INACTIVE").contains(nextStatus)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Status", "Status must be AVAILABLE, ON_TRIP, MAINTENANCE, or INACTIVE");
        }
        amb.setStatus(nextStatus);
        return toVehicleDto(ambulanceRepository.save(amb));
    }

    @Transactional(readOnly = true)
    public List<StaffTripDto> listDriverTrips(String statusFilter) {
        Long tenantId = tenantGuard.currentTenantId();
        List<Ambulance> fleet = ambulanceRepository.findAllByTenantIdOrderByIdAsc(tenantId);
        Map<Long, Ambulance> ambMap = new HashMap<>();
        for (Ambulance a : fleet) {
            ambMap.put(a.getId(), a);
        }
        String normalizedFilter = statusFilter != null && !statusFilter.isBlank() ? statusFilter.trim().toUpperCase(Locale.ROOT) : null;

        return tripRepository.findTop100ByTenantIdOrderByRequestedAtDesc(tenantId).stream()
                .filter(t -> normalizedFilter == null || "ALL".equals(normalizedFilter) || normalizedFilter.equalsIgnoreCase(t.getStatus()))
                .map(t -> toStaffTripDto(t, t.getAmbulanceId() != null ? ambMap.get(t.getAmbulanceId()) : null))
                .toList();
    }

    @Transactional
    public StaffTripDto acceptTrip(Long tripId, AcceptTripRequest req) {
        Long tenantId = tenantGuard.currentTenantId();
        AmbulanceTrip trip = tripRepository.findByIdAndTenantId(tripId, tenantId)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance request not found"));

        if (!"REQUESTED".equalsIgnoreCase(trip.getStatus())) {
            throw new HospitalDomainException(HttpStatus.CONFLICT, "Already Handled",
                    "This request has already been accepted or closed (" + trip.getStatus() + ")");
        }

        User driver = currentStaffUser(tenantId);
        if (driver == null) {
            throw new HospitalDomainException(HttpStatus.FORBIDDEN, "Driver Account Missing",
                    "Authenticated staff account could not be resolved for this hospital");
        }

        Ambulance chosen = claimVehicleForAccept(tenantId, trip.getRequestedCategory(), req != null ? req.ambulanceId() : null, driver.getId());

        String driverPhone = cleanText(req != null ? req.contactPhone() : null, 30);
        if (driverPhone == null && chosen != null) {
            driverPhone = cleanText(chosen.getContactPhone(), 30);
        }
        if (driverPhone == null) {
            driverPhone = cleanText(driver.getPhone(), 30);
        }
        if (driverPhone == null) {
            Tenant tenant = tenantRepository.findById(tenantId).orElse(null);
            driverPhone = tenant != null ? tenant.getContactPhone() : null;
        }
        if (driverPhone == null || extractLast10Digits(driverPhone) == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Contact Phone Required",
                    "A valid driver/ambulance contact phone number is required to accept this request");
        }

        LocalDateTime now = LocalDateTime.now();
        // Store ONLY real driver-reported GPS coordinates; null until real GPS arrives
        BigDecimal initLat = req != null ? validLatOrNull(req.currentLat()) : null;
        BigDecimal initLng = req != null ? validLngOrNull(req.currentLng()) : null;
        LocalDateTime locAt = (initLat != null && initLng != null) ? now : null;
        if (locAt == null) {
            initLat = null;
            initLng = null;
        }

        int claimed = tripRepository.claimRequestedTrip(
                tripId,
                tenantId,
                driver.getId(),
                driver.getFullName(),
                driverPhone,
                chosen != null ? chosen.getId() : null,
                now,
                initLat,
                initLng,
                locAt
        );
        if (claimed == 0) {
            // Another concurrent driver won the atomic race; @Transactional rolls back claimVehicleForAccept
            throw new HospitalDomainException(HttpStatus.CONFLICT, "Already Handled",
                    "Another driver just accepted this request");
        }

        if (chosen != null && locAt != null) {
            chosen.setCurrentLat(initLat);
            chosen.setCurrentLng(initLng);
            chosen.setLocationUpdatedAt(now);
            ambulanceRepository.save(chosen);
        }

        AmbulanceTrip saved = tripRepository.findByIdAndTenantId(tripId, tenantId)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance request not found"));
        return toStaffTripDto(saved, chosen);
    }

    @Transactional
    public StaffTripDto updateTripLocation(Long tripId, UpdateLocationRequest req) {
        Long tenantId = tenantGuard.currentTenantId();
        if (req == null || req.lat() == null || req.lng() == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Coordinates Required", "lat and lng are required");
        }
        BigDecimal lat = validLatOrNull(req.lat());
        BigDecimal lng = validLngOrNull(req.lng());
        if (lat == null || lng == null) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Coordinates", "Coordinates out of range");
        }

        AmbulanceTrip trip = tripRepository.findByIdAndTenantId(tripId, tenantId)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance request not found"));
        assertCanOperateTrip(trip);

        if ("REQUESTED".equalsIgnoreCase(trip.getStatus())
                || "COMPLETED".equalsIgnoreCase(trip.getStatus())
                || "CANCELLED".equalsIgnoreCase(trip.getStatus())) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid State",
                    "Live location can only be updated while trip is active (" + trip.getStatus() + ")");
        }

        LocalDateTime now = LocalDateTime.now();
        trip.setCurrentLat(lat);
        trip.setCurrentLng(lng);
        trip.setLocationUpdatedAt(now);
        AmbulanceTrip saved = tripRepository.save(trip);

        Ambulance amb = null;
        if (trip.getAmbulanceId() != null) {
            amb = ambulanceRepository.findByIdAndTenantId(trip.getAmbulanceId(), tenantId).orElse(null);
            if (amb != null) {
                amb.setCurrentLat(lat);
                amb.setCurrentLng(lng);
                amb.setLocationUpdatedAt(now);
                ambulanceRepository.save(amb);
            }
        }
        return toStaffTripDto(saved, amb);
    }

    @Transactional
    public StaffTripDto updateTripStatus(Long tripId, UpdateTripStatusRequest req) {
        Long tenantId = tenantGuard.currentTenantId();
        AmbulanceTrip trip = tripRepository.findByIdAndTenantId(tripId, tenantId)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Not Found", "Ambulance request not found"));
        assertCanOperateTrip(trip);

        String current = trip.getStatus() != null ? trip.getStatus().toUpperCase(Locale.ROOT) : "";
        String next = req != null && req.status() != null ? req.status().trim().toUpperCase(Locale.ROOT) : "";
        if ("REQUESTED".equals(current) && "CANCELLED".equals(next)) {
            // Allowed only for elevated roles (assertCanOperateTrip rejects AMBULANCE_DRIVER when driverId is null)
        } else if (!ALLOWED_TRIP_TRANSITIONS.getOrDefault(current, Set.of()).contains(next)) {
            throw new HospitalDomainException(HttpStatus.BAD_REQUEST, "Invalid Transition",
                    "Cannot move trip from " + current + " to " + next);
        }

        LocalDateTime now = LocalDateTime.now();
        trip.setStatus(next);
        if ("COMPLETED".equals(next) || "CANCELLED".equals(next)) {
            trip.setCompletedAt(now);
        }

        AmbulanceTrip saved = tripRepository.save(trip);
        Ambulance amb = null;
        if (trip.getAmbulanceId() != null) {
            amb = ambulanceRepository.findByIdAndTenantId(trip.getAmbulanceId(), tenantId).orElse(null);
            if (amb != null && ("COMPLETED".equals(next) || "CANCELLED".equals(next))) {
                amb.setStatus("AVAILABLE");
                amb.setAssignedDriverId(null);
                ambulanceRepository.save(amb);
            }
        }
        return toStaffTripDto(saved, amb);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private Tenant requireActivePublicTenant(Long tenantId) {
        Tenant tenant = tenantRepository.findById(tenantId)
                .filter(t -> t.getDeletedAt() == null)
                .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Hospital Not Found", "Hospital not found"));
        var ent = subscriptionService.getEntitlements(tenantId);
        if (ent != null && ("SUSPENDED".equalsIgnoreCase(ent.getTenantStatus())
                || (ent.getFeatureMap() != null && Boolean.FALSE.equals(ent.getFeatureMap().get("PUBLIC_PORTAL"))))) {
            throw new HospitalDomainException(HttpStatus.FORBIDDEN, "Portal Disabled", "Public portal disabled for this hospital");
        }
        return tenant;
    }

    private Ambulance claimVehicleForAccept(Long tenantId, String requestedCategory, Long requestedAmbulanceId, Long driverId) {
        if (requestedAmbulanceId != null) {
            Ambulance explicit = ambulanceRepository.findByIdAndTenantId(requestedAmbulanceId, tenantId)
                    .orElseThrow(() -> new HospitalDomainException(HttpStatus.NOT_FOUND, "Ambulance Not Found", "Selected ambulance not found"));
            int claimed = ambulanceRepository.claimAvailableVehicle(explicit.getId(), tenantId, driverId);
            if (claimed == 0) {
                throw new HospitalDomainException(HttpStatus.CONFLICT, "Ambulance Busy", "Selected ambulance is not currently available");
            }
            return ambulanceRepository.findByIdAndTenantId(explicit.getId(), tenantId).orElse(explicit);
        }

        List<Ambulance> fleet = ambulanceRepository.findAllByTenantIdAndIsActiveTrueOrderByIdAsc(tenantId);
        String cat = normalizeCategory(requestedCategory, null);
        List<Ambulance> ordered = new ArrayList<>();
        fleet.stream()
                .filter(a -> "AVAILABLE".equalsIgnoreCase(a.getStatus()))
                .filter(a -> cat.equals(normalizeCategory(a.getAmbulanceCategory(), a.getVehicleType())))
                .forEach(ordered::add);
        fleet.stream()
                .filter(a -> "AVAILABLE".equalsIgnoreCase(a.getStatus()))
                .filter(a -> !cat.equals(normalizeCategory(a.getAmbulanceCategory(), a.getVehicleType())))
                .forEach(ordered::add);

        for (Ambulance candidate : ordered) {
            if (ambulanceRepository.claimAvailableVehicle(candidate.getId(), tenantId, driverId) > 0) {
                return ambulanceRepository.findByIdAndTenantId(candidate.getId(), tenantId).orElse(candidate);
            }
        }
        return null;
    }

    private User currentStaffUser(Long tenantId) {
        TenantContext ctx = TenantContext.get();
        if (ctx == null || ctx.userId() == null || ctx.userId().isBlank()) {
            return null;
        }
        String uid = ctx.userId().trim();
        Optional<User> resolved = Optional.empty();
        try {
            resolved = userRepository.findByIdAndDeletedAtIsNull(Long.parseLong(uid));
        } catch (NumberFormatException ignored) {
            // UUID userId
        }
        if (resolved.isEmpty()) {
            resolved = userRepository.findByUuidAndDeletedAtIsNull(uid);
        }
        return resolved
                .filter(u -> Objects.equals(u.getTenantId(), tenantId) || tenantGuard.isSuperAdmin())
                .orElse(null);
    }

    void assertCanOperateTrip(AmbulanceTrip trip) {
        TenantContext ctx = TenantContext.get();
        if (ctx == null) {
            throw new HospitalDomainException(HttpStatus.FORBIDDEN, "Forbidden", "Missing staff authentication");
        }
        List<String> roles = ctx.roles() != null ? ctx.roles() : List.of();
        boolean elevated = roles.stream().anyMatch(r ->
                "HOSPITAL_ADMIN".equalsIgnoreCase(r) || "SUPER_ADMIN".equalsIgnoreCase(r) || "EMERGENCY".equalsIgnoreCase(r));
        if (elevated) {
            return;
        }
        User actor = currentStaffUser(trip.getTenantId());
        if (actor == null || trip.getDriverId() == null || !trip.getDriverId().equals(actor.getId())) {
            throw new HospitalDomainException(HttpStatus.FORBIDDEN, "Forbidden",
                    "A driver may update only trips assigned to them in their own hospital");
        }
    }

    private void enforcePublicRateLimit(Long tenantId, String phone10, String ip, String emergencyPhone) {
        java.time.Instant now = java.time.Instant.now();
        String callMsg = (emergencyPhone != null && !emergencyPhone.isBlank())
                ? "Too many booking requests for this number. Please call " + emergencyPhone + " immediately for emergency dispatch."
                : "Too many booking requests. Please call the hospital emergency helpline immediately.";

        if (!rateLimitConfig.allowWindow(
                phoneRateBuckets,
                tenantId + ":" + phone10,
                rateLimitConfig.maxPerPhone(),
                rateLimitConfig.phoneWindowSeconds(),
                now)) {
            throw new HospitalDomainException(HttpStatus.TOO_MANY_REQUESTS, "Rate Limit", callMsg);
        }

        if (rateLimitConfig.isIpLimitEnabled()) {
            String ipKey = ip != null && !ip.isBlank() ? ip : "unknown";
            if (!rateLimitConfig.allowWindow(
                    ipRateBuckets,
                    ipKey,
                    rateLimitConfig.maxPerIp(),
                    rateLimitConfig.ipWindowSeconds(),
                    now)) {
                throw new HospitalDomainException(HttpStatus.TOO_MANY_REQUESTS, "Rate Limit", callMsg);
            }
        }
    }

    private String generateUniqueRef(Long tenantId) {
        for (int attempt = 0; attempt < 8; attempt++) {
            StringBuilder sb = new StringBuilder("AMB-");
            for (int i = 0; i < 6; i++) {
                sb.append(REF_CHARS.charAt(RNG.nextInt(REF_CHARS.length())));
            }
            String candidate = sb.toString();
            if (tripRepository.findByTenantIdAndBookingReferenceIgnoreCase(tenantId, candidate).isEmpty()) {
                return candidate;
            }
        }
        return "AMB-" + Long.toString(Math.abs(RNG.nextLong()), 36).toUpperCase(Locale.ROOT).substring(0, 6);
    }

    private PublicAmbulanceTrackDto toPublicTrackDto(AmbulanceTrip trip, Ambulance amb, Tenant tenant, Branch primaryBranch) {
        boolean accepted = Set.of("DISPATCHED", "AT_PICKUP", "EN_ROUTE", "COMPLETED").contains(
                trip.getStatus() != null ? trip.getStatus().toUpperCase(Locale.ROOT) : "");
        CategoryTemplate tpl = TEMPLATE_BY_CAT.getOrDefault(
                normalizeCategory(trip.getRequestedCategory(), null), CATEGORY_TEMPLATES.get(2));

        String contactPhone = accepted ? firstNonBlank(trip.getDriverPhone(), amb != null ? amb.getContactPhone() : null) : null;
        BigDecimal curLat = accepted ? trip.getCurrentLat() : null;
        BigDecimal curLng = accepted ? trip.getCurrentLng() : null;
        LocalDateTime locUpdated = accepted ? trip.getLocationUpdatedAt() : null;
        double[] distEta = computeDistanceAndEta(trip, curLat, curLng);
        Long ageSeconds = computeLocationAgeSeconds(locUpdated);

        String hospPhone = resolveEmergencyPhone(tenant, primaryBranch);

        return new PublicAmbulanceTrackDto(
                trip.getBookingReference(),
                trip.getStatus(),
                statusLabel(trip.getStatus()),
                trip.getRequestedCategory(),
                tpl.title(),
                trip.getCallerName(),
                maskPhone(trip.getCallerPhone()),
                trip.getPickupAddress(),
                trip.getDestination(),
                trip.getEmergencyNotes(),
                accepted,
                accepted ? trip.getDriverName() : null,
                contactPhone,
                accepted && amb != null ? amb.getRegistrationNumber() : null,
                accepted && amb != null ? amb.getDisplayName() : null,
                trip.getPickupLat(),
                trip.getPickupLng(),
                trip.getDestinationLat(),
                trip.getDestinationLng(),
                curLat,
                curLng,
                distEta != null ? distEta[0] : null,
                distEta != null ? (int) distEta[1] : null,
                ageSeconds,
                trip.getRequestedAt(),
                trip.getAcceptedAt(),
                locUpdated,
                trip.getCompletedAt(),
                tenant.getName(),
                tenant.getSlug(),
                hospPhone,
                isDemoHospital(tenant)
        );
    }

    private StaffTripDto toStaffTripDto(AmbulanceTrip trip, Ambulance amb) {
        double[] distEta = computeDistanceAndEta(trip, trip.getCurrentLat(), trip.getCurrentLng());
        Long ageSeconds = computeLocationAgeSeconds(trip.getLocationUpdatedAt());
        return new StaffTripDto(
                trip.getId(),
                trip.getTenantId(),
                trip.getBookingReference(),
                trip.getRequestedCategory(),
                trip.getStatus(),
                statusLabel(trip.getStatus()),
                trip.getCallerName(),
                trip.getCallerPhone(),
                trip.getPatientUhid(),
                trip.getPickupAddress(),
                trip.getDestination(),
                trip.getEmergencyNotes(),
                trip.getAmbulanceId(),
                amb != null ? amb.getRegistrationNumber() : null,
                amb != null ? amb.getDisplayName() : null,
                trip.getDriverId(),
                trip.getDriverName(),
                trip.getDriverPhone(),
                trip.getPickupLat(),
                trip.getPickupLng(),
                trip.getDestinationLat(),
                trip.getDestinationLng(),
                trip.getCurrentLat(),
                trip.getCurrentLng(),
                distEta != null ? distEta[0] : null,
                distEta != null ? (int) distEta[1] : null,
                ageSeconds,
                trip.getRequestedAt(),
                trip.getAcceptedAt(),
                trip.getLocationUpdatedAt(),
                trip.getCompletedAt()
        );
    }

    private AmbulanceVehicleDto toVehicleDto(Ambulance a) {
        return new AmbulanceVehicleDto(
                a.getId(),
                a.getTenantId(),
                a.getBranchId(),
                a.getRegistrationNumber(),
                a.getVehicleType(),
                normalizeCategory(a.getAmbulanceCategory(), a.getVehicleType()),
                a.getDisplayName(),
                a.getFeaturesSummary(),
                a.getContactPhone(),
                a.getBaseFare(),
                a.getPerKmRate(),
                a.getStatus(),
                a.getAssignedDriverId(),
                a.getCurrentLat(),
                a.getCurrentLng(),
                a.getLocationUpdatedAt(),
                Boolean.TRUE.equals(a.getIsActive())
        );
    }

    private static Long computeLocationAgeSeconds(LocalDateTime updatedAt) {
        if (updatedAt == null) return null;
        return Math.max(0L, Duration.between(updatedAt, LocalDateTime.now()).getSeconds());
    }

    private static double[] computeDistanceAndEta(AmbulanceTrip trip, BigDecimal curLat, BigDecimal curLng) {
        if (curLat == null || curLng == null) return null;
        String st = trip.getStatus() != null ? trip.getStatus().toUpperCase(Locale.ROOT) : "";
        BigDecimal targetLat = "EN_ROUTE".equals(st) || "COMPLETED".equals(st) ? trip.getDestinationLat() : trip.getPickupLat();
        BigDecimal targetLng = "EN_ROUTE".equals(st) || "COMPLETED".equals(st) ? trip.getDestinationLng() : trip.getPickupLng();
        if (targetLat == null || targetLng == null) return null;
        double km = haversineKm(curLat.doubleValue(), curLng.doubleValue(), targetLat.doubleValue(), targetLng.doubleValue());
        double roundedKm = Math.round(km * 10.0) / 10.0;
        int eta = "COMPLETED".equals(st) ? 0 : Math.max(1, (int) Math.ceil((km / 35.0) * 60.0));
        return new double[]{roundedKm, eta};
    }

    private static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double r = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return r * 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    }

    private static boolean isDemoHospital(Tenant tenant) {
        if (tenant == null) return false;
        if (Boolean.TRUE.equals(tenant.getIsDemo())) return true;
        return Long.valueOf(30002L).equals(tenant.getId()) || Long.valueOf(30003L).equals(tenant.getId());
    }

    private static String resolveEmergencyPhone(Tenant tenant, Branch primaryBranch) {
        if (primaryBranch != null && primaryBranch.getPhone() != null && !primaryBranch.getPhone().isBlank()) {
            return primaryBranch.getPhone().trim();
        }
        return tenant != null && tenant.getContactPhone() != null && !tenant.getContactPhone().isBlank()
                ? tenant.getContactPhone().trim()
                : null;
    }

    private static BigDecimal validLatOrNull(BigDecimal v) {
        if (v == null) return null;
        double d = v.doubleValue();
        if (d < -90.0 || d > 90.0 || (d == 0.0)) return null;
        return v.setScale(7, RoundingMode.HALF_UP);
    }

    private static BigDecimal validLngOrNull(BigDecimal v) {
        if (v == null) return null;
        double d = v.doubleValue();
        if (d < -180.0 || d > 180.0 || (d == 0.0)) return null;
        return v.setScale(7, RoundingMode.HALF_UP);
    }

    private static String statusLabel(String status) {
        if (status == null) return "Unknown";
        return switch (status.toUpperCase(Locale.ROOT)) {
            case "REQUESTED" -> "Waiting for Driver Acceptance";
            case "DISPATCHED" -> "Driver Accepted — On the Way to Pickup";
            case "AT_PICKUP" -> "Ambulance Arrived at Pickup";
            case "EN_ROUTE" -> "Patient Onboard — Heading to Hospital";
            case "COMPLETED" -> "Trip Completed";
            case "CANCELLED" -> "Booking Cancelled";
            default -> status;
        };
    }

    private static String normalizeCategory(String category, String fallbackVehicleType) {
        if (category != null && !category.isBlank()) {
            String c = category.trim().toUpperCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
            if ("ALS".equals(c)) return "ICU";
            if ("BLS".equals(c)) return "AC";
            return c;
        }
        if ("ALS".equalsIgnoreCase(fallbackVehicleType)) return "ICU";
        if ("NEONATAL".equalsIgnoreCase(fallbackVehicleType)) return "NEONATAL";
        return "NON_AC";
    }

    private static String extractLast10Digits(String raw) {
        if (raw == null) return null;
        String digits = raw.replaceAll("\\D", "");
        if (digits.length() < 10) return null;
        return digits.substring(digits.length() - 10);
    }

    private static String maskPhone(String raw) {
        String last10 = extractLast10Digits(raw);
        if (last10 == null) return "******";
        return "******" + last10.substring(6);
    }

    private static String cleanText(String s, int maxLen) {
        if (s == null) return null;
        String t = s.trim();
        if (t.isEmpty()) return null;
        return t.length() <= maxLen ? t : t.substring(0, maxLen);
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) return a.trim();
        if (b != null && !b.isBlank()) return b.trim();
        return null;
    }
}
