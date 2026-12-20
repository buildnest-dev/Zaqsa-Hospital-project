#!/usr/bin/env python3
"""Role-by-role screen API verification (200 allowed + 403 blocked) for Aarogya Demo (30002).

Based on frontend/src/lib/roles.ts and GatewayRbacPolicy.java.

Usage:
  API_BASE_URL=http://127.0.0.1:8080 DEMO_STAFF_PASSWORD="<password>" python scripts/verify_role_screens.py

Environment variables:
  API_BASE_URL            Backend or /api root (default: http://127.0.0.1:8080)
  TENANT_ID               Default: 30002
  DEMO_STAFF_PASSWORD     Password for all seeded Aarogya users (or per-role PASS_<ROLE>)
  SKIP_REPORTS            Set to "1" to skip /reports/* checks when report-service is offline
"""

import json
import os
import sys
import urllib.error
import urllib.request

BASE = (os.environ.get("API_BASE_URL") or os.environ.get("API_BASE") or "http://127.0.0.1:8080").rstrip("/")
TENANT_ID = int(os.environ.get("TENANT_ID") or "30002")
SKIP_REPORTS = os.environ.get("SKIP_REPORTS", "").strip() == "1"

ROLE_USERS = [
    ("HOSPITAL_ADMIN", "admin_aarogya"),
    ("RECEPTIONIST", "reception_aarogya"),
    ("DOCTOR", "dr_ananya_mukherjee"),
    ("NURSE", "nurse_aarogya"),
    ("LAB_TECH", "lab_aarogya"),
    ("RADIOLOGIST", "radiology_aarogya"),
    ("PHARMACIST", "pharmacy_aarogya"),
]


def http_req(method, path, body=None, token=None, timeout=60):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:
        return 0, str(e)


def role_password(role):
    val = (os.environ.get(f"PASS_{role}") or os.environ.get("DEMO_STAFF_PASSWORD") or "").strip()
    if not val:
        print(
            f"ERROR: Password env var missing for {role}. Set DEMO_STAFF_PASSWORD (or PASS_{role}).",
            file=sys.stderr,
        )
        sys.exit(1)
    return val


def main():
    tokens = {}
    for role, username in ROLE_USERS:
        pw = role_password(role)
        st, raw = http_req("POST", "/auth/login", {"username": username, "password": pw, "tenantId": TENANT_ID})
        if st != 200:
            print(f"FATAL: Login failed for {role} ({username}): HTTP {st} {raw[:150]}", file=sys.stderr)
            sys.exit(1)
        tokens[role] = json.loads(raw).get("accessToken")

    # Discover a real branchId & patient UUID in Aarogya (never hardcoded)
    st_b, raw_b = http_req("GET", f"/auth/admin/branches?tenantId={TENANT_ID}", token=tokens["HOSPITAL_ADMIN"])
    branches = json.loads(raw_b) if st_b == 200 else []
    branch_id = branches[0]["id"] if branches else TENANT_ID

    st_p, raw_p = http_req("GET", "/patients/search?q=&page=0&size=5", token=tokens["HOSPITAL_ADMIN"])
    patients = (json.loads(raw_p).get("content") or []) if st_p == 200 else []
    if not patients:
        print("FATAL: No Aarogya patients returned from /patients/search", file=sys.stderr)
        sys.exit(1)
    patient_uuid = patients[0]["id"]

    # Each entry: (role, method, path, expected_status, body_or_none, check_reports_flag)
    checks = [
        # HOSPITAL_ADMIN
        ("HOSPITAL_ADMIN", "GET", "/auth/entitlements", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", f"/auth/admin/branches?tenantId={TENANT_ID}", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", f"/auth/admin/departments?branchId={branch_id}", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", f"/auth/admin/users?tenantId={TENANT_ID}&page=0&size=10", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/queue/summary/today", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/test-bookings?source=DIRECT", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/test-bookings?source=DOCTOR_REFERRAL", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/lab/worklist", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/radiology/orders", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/pharmacy/drugs?page=0&size=10", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/billing/ledger", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/ipd/beds/board", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/hr/staff?activeOnly=false", 200, None, False),
        ("HOSPITAL_ADMIN", "GET", "/reports/bed-occupancy", 200, None, True),
        ("HOSPITAL_ADMIN", "GET", "/auth/superadmin/tenants", 403, None, False),
        ("HOSPITAL_ADMIN", "GET", "/actuator/env", 403, None, False),
        ("HOSPITAL_ADMIN", "GET", "/patient/profile", 403, None, False),

        # RECEPTIONIST
        ("RECEPTIONIST", "GET", "/auth/entitlements", 200, None, False),
        ("RECEPTIONIST", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("RECEPTIONIST", "GET", "/queue/summary/today", 200, None, False),
        ("RECEPTIONIST", "GET", "/test-bookings?source=DIRECT", 200, None, False),
        ("RECEPTIONIST", "GET", "/test-bookings?source=DOCTOR_REFERRAL", 200, None, False),
        ("RECEPTIONIST", "GET", "/hr/attendance/summary", 200, None, False),
        ("RECEPTIONIST", "GET", "/pharmacy/drugs", 403, None, False),
        ("RECEPTIONIST", "GET", "/billing/ledger", 403, None, False),
        ("RECEPTIONIST", "GET", "/lab/worklist", 403, None, False),
        ("RECEPTIONIST", "GET", "/radiology/orders", 403, None, False),
        ("RECEPTIONIST", "GET", f"/auth/admin/users?tenantId={TENANT_ID}", 403, None, False),

        # DOCTOR
        ("DOCTOR", "GET", "/auth/entitlements", 200, None, False),
        ("DOCTOR", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("DOCTOR", "GET", "/queue/summary/today", 200, None, False),
        ("DOCTOR", "GET", f"/emr/encounters/patient/{patient_uuid}", 200, None, False),
        ("DOCTOR", "GET", "/test-bookings?source=DOCTOR_REFERRAL", 200, None, False),
        ("DOCTOR", "GET", "/lab/worklist", 200, None, False),
        ("DOCTOR", "GET", "/radiology/orders", 200, None, False),
        ("DOCTOR", "GET", "/ipd/beds/board", 200, None, False),
        ("DOCTOR", "GET", "/reports/bed-occupancy", 200, None, True),
        ("DOCTOR", "POST", "/test-bookings", 403, {"uhid": "NEW2026000001", "catalogId": 1, "bookingDate": "2099-01-01"}, False),
        ("DOCTOR", "GET", "/pharmacy/stock", 403, None, False),
        ("DOCTOR", "GET", "/billing/ledger", 403, None, False),
        ("DOCTOR", "GET", f"/auth/admin/users?tenantId={TENANT_ID}", 403, None, False),

        # NURSE
        ("NURSE", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("NURSE", "GET", "/queue/summary/today", 200, None, False),
        ("NURSE", "GET", f"/emr/encounters/patient/{patient_uuid}", 200, None, False),
        ("NURSE", "GET", "/ipd/beds/board", 200, None, False),
        ("NURSE", "GET", "/lab/worklist", 200, None, False),
        ("NURSE", "GET", "/radiology/orders", 200, None, False),
        ("NURSE", "GET", "/pharmacy/drugs", 200, None, False),
        ("NURSE", "GET", "/test-bookings?source=DIRECT", 403, None, False),
        ("NURSE", "GET", "/billing/ledger", 403, None, False),
        ("NURSE", "GET", "/pharmacy/stock", 403, None, False),
        ("NURSE", "GET", f"/auth/admin/users?tenantId={TENANT_ID}", 403, None, False),

        # LAB_TECH
        ("LAB_TECH", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("LAB_TECH", "GET", "/lab/worklist", 200, None, False),
        ("LAB_TECH", "GET", "/test-bookings?source=DIRECT&department=LAB", 200, None, False),
        ("LAB_TECH", "GET", "/test-bookings?source=DOCTOR_REFERRAL&department=LAB", 200, None, False),
        ("LAB_TECH", "GET", "/hr/attendance/summary", 200, None, False),
        ("LAB_TECH", "GET", "/test-bookings?source=DIRECT&department=RADIOLOGY", 403, None, False),
        ("LAB_TECH", "GET", "/radiology/orders", 403, None, False),
        ("LAB_TECH", "GET", "/pharmacy/stock", 403, None, False),
        ("LAB_TECH", "GET", "/billing/ledger", 403, None, False),
        ("LAB_TECH", "GET", f"/emr/encounters/patient/{patient_uuid}", 403, None, False),

        # RADIOLOGIST
        ("RADIOLOGIST", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("RADIOLOGIST", "GET", "/radiology/orders", 200, None, False),
        ("RADIOLOGIST", "GET", "/test-bookings?source=DIRECT&department=RADIOLOGY", 200, None, False),
        ("RADIOLOGIST", "GET", "/test-bookings?source=DOCTOR_REFERRAL&department=RADIOLOGY", 200, None, False),
        ("RADIOLOGIST", "GET", "/hr/attendance/summary", 200, None, False),
        ("RADIOLOGIST", "GET", "/test-bookings?source=DIRECT&department=LAB", 403, None, False),
        ("RADIOLOGIST", "GET", "/lab/worklist", 403, None, False),
        ("RADIOLOGIST", "GET", "/pharmacy/stock", 403, None, False),
        ("RADIOLOGIST", "GET", "/billing/ledger", 403, None, False),
        ("RADIOLOGIST", "GET", f"/emr/encounters/patient/{patient_uuid}", 403, None, False),

        # PHARMACIST
        ("PHARMACIST", "GET", "/patients/search?q=&page=0&size=10", 200, None, False),
        ("PHARMACIST", "GET", "/pharmacy/drugs?page=0&size=10", 200, None, False),
        ("PHARMACIST", "GET", "/pharmacy/stock?page=0&size=10", 200, None, False),
        ("PHARMACIST", "GET", "/pharmacy/dispense/queue?page=0&size=10", 200, None, False),
        ("PHARMACIST", "GET", "/billing/ledger", 200, None, False),
        ("PHARMACIST", "GET", f"/emr/encounters/patient/{patient_uuid}", 200, None, False),
        ("PHARMACIST", "GET", "/test-bookings?source=DIRECT", 403, None, False),
        ("PHARMACIST", "GET", "/lab/worklist", 403, None, False),
        ("PHARMACIST", "GET", "/radiology/orders", 403, None, False),
        ("PHARMACIST", "GET", "/ipd/beds/board", 403, None, False),
        ("PHARMACIST", "GET", f"/auth/admin/users?tenantId={TENANT_ID}", 403, None, False),
    ]

    print(f"{'ROLE':<16} {'METHOD':<6} {'ENDPOINT':<52} {'EXP':<4} {'GOT':<4} RESULT")
    print("-" * 94)

    passed = 0
    skipped = 0
    failed = 0
    failures = []

    for role, method, path, expected, body, is_report in checks:
        short_path = path if len(path) <= 50 else path[:47] + "..."
        if is_report and SKIP_REPORTS:
            skipped += 1
            print(f"{role:<16} {method:<6} {short_path:<52} {expected:<4} {'--':<4} SKIP (SKIP_REPORTS=1)")
            continue
        st, _ = http_req(method, path, body=body, token=tokens[role])
        ok = st == expected
        res = "PASS" if ok else "FAIL"
        if ok:
            passed += 1
        else:
            failed += 1
            failures.append((role, method, path, expected, st))
        print(f"{role:<16} {method:<6} {short_path:<52} {expected:<4} {st:<4} {res}")

    print("-" * 94)
    print(f"SUMMARY: {passed} passed / {skipped} skipped / {failed} failed (total {len(checks)})")
    if failures:
        for f in failures:
            print(f"FAILED: role={f[0]} {f[1]} {f[2]} expected={f[3]} got={f[4]}")
        sys.exit(1)


if __name__ == "__main__":
    main()
