#!/usr/bin/env python3
"""Comprehensive API verification suite for ZAQSA Hospital OS.

Usage:
  API_BASE_URL=http://127.0.0.1:8080 SKIP_REPORTS=1 python scripts/verify_all.py
  # Or against deployed Vercel/Render (defaults):
  python scripts/verify_all.py

Environment variables:
  API_BASE_URL          API root (default: https://frontend-sigma-six-yrqzl7zo8s.vercel.app/api)
  DIRECT_CORE_URL       Direct hospital-core health URL (default: https://zaqsa-hospital-core.onrender.com or API_BASE_URL)
  DIRECT_REPORT_URL     Direct report-service health URL (default: https://zaqsa-report-service.onrender.com)
  SKIP_REPORTS          Set to "1" for local runs without report-service
  DEMO_STAFF_PASSWORD   Password for seeded Aarogya staff accounts
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = (os.environ.get("API_BASE_URL") or os.environ.get("API_BASE") or "https://frontend-sigma-six-yrqzl7zo8s.vercel.app/api").rstrip("/")
DEFAULT_CORE = BASE if BASE.startswith("http://127.0.0.1") or BASE.startswith("http://localhost") else "https://zaqsa-hospital-core.onrender.com"
DIRECT_CORE = (os.environ.get("DIRECT_CORE_URL") or DEFAULT_CORE).rstrip("/")
DIRECT_REPORT = (os.environ.get("DIRECT_REPORT_URL") or "https://zaqsa-report-service.onrender.com").rstrip("/")
SKIP_REPORTS = os.environ.get("SKIP_REPORTS", "").strip() == "1"
PASSWORD = os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
TENANT_ID = int(os.environ.get("VERIFY_TENANT_ID") or "30002")

# (name, status, detail) where status in {"PASS", "SKIP", "FAIL"}
results = []


def http_req(method, url, body=None, token=None, timeout=90):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "*/*"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            ct = resp.headers.get("Content-Type", "")
            return resp.status, ct, raw
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()
    except Exception as e:
        return 0, "", str(e).encode("utf-8")


def rec(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    results.append((name, status, detail))
    print(f"[{status}] {name}: {detail}")


def skip(name, reason):
    results.append((name, "SKIP", reason))
    print(f"[SKIP] {name}: {reason}")


def json_body(raw):
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception:
        return None


def main():
    # 1. Health & Public Endpoints (discover branch_id & doctor_id dynamically)
    st, _, raw = http_req("GET", f"{DIRECT_CORE}/actuator/health")
    rec("Direct hospital-core /actuator/health", st == 200, f"HTTP {st} ({len(raw)} bytes)")

    if SKIP_REPORTS:
        skip("Direct report-service /health", "SKIP_REPORTS=1")
    else:
        st, _, raw = http_req("GET", f"{DIRECT_REPORT}/health")
        rec("Direct report-service /health", st == 200, f"HTTP {st} ({len(raw)} bytes)")

    st_h, _, raw_h = http_req("GET", f"{BASE}/public/hospital?tenantId={TENANT_ID}")
    rec("Public /public/hospital", st_h == 200, f"HTTP {st_h} ({len(raw_h)} bytes)")

    st_dep, _, raw_dep = http_req("GET", f"{BASE}/public/departments?tenantId={TENANT_ID}")
    depts = json_body(raw_dep) if st_dep == 200 else None
    rec("Public /public/departments", st_dep == 200 and isinstance(depts, list), f"HTTP {st_dep} ({len(raw_dep)} bytes)")

    st_doc_list, _, raw_doc_list = http_req("GET", f"{BASE}/public/doctors?tenantId={TENANT_ID}")
    doctors = json_body(raw_doc_list) if st_doc_list == 200 else None
    rec("Public /public/doctors", st_doc_list == 200 and isinstance(doctors, list), f"HTTP {st_doc_list} ({len(raw_doc_list)} bytes)")

    doctor_id = None
    branch_id = None
    if isinstance(doctors, list) and doctors:
        # Prefer Dr. Ananya Mukherjee if present, otherwise first active doctor
        preferred = next((d for d in doctors if "ananya" in str(d.get("fullName", "")).lower()), doctors[0])
        doctor_id = preferred.get("id")
        branch_id = preferred.get("branchId")
    if branch_id is None and isinstance(depts, list) and depts:
        branch_id = depts[0].get("branchId")

    if doctor_id is not None:
        for label, url in [
            (f"Public /public/doctors/{doctor_id}", f"{BASE}/public/doctors/{doctor_id}?tenantId={TENANT_ID}"),
            (f"Public /public/queue/doctors/{doctor_id}/status", f"{BASE}/public/queue/doctors/{doctor_id}/status"),
            (f"Public /public/queue/display/{doctor_id}", f"{BASE}/public/queue/display/{doctor_id}"),
        ]:
            st, _, raw = http_req("GET", url)
            rec(label, st == 200, f"HTTP {st} ({len(raw)} bytes)")
    else:
        for label in ("Public /public/doctors/{id}", "Public /public/queue/doctors/{id}/status", "Public /public/queue/display/{id}"):
            rec(label, False, "No active public doctor returned by /public/doctors")

    st, _, raw = http_req("POST", f"{BASE}/public/queue/track", {"uhid": "NEW2026000004", "phoneLast4": "1020"})
    rec("Public /public/queue/track", st == 200 and b"tokens" in raw, f"HTTP {st}")

    # 2. Logins across all 12 Aarogya roles
    roles_to_test = [
        ("admin_aarogya", "HOSPITAL_ADMIN"),
        ("owner_aarogya", "OWNER"),
        ("ms_aarogya", "MEDICAL_DIRECTOR"),
        ("dr_ananya_mukherjee", "DOCTOR"),
        ("reception_aarogya", "RECEPTIONIST"),
        ("nurse_aarogya", "NURSE"),
        ("emergency_aarogya", "EMERGENCY"),
        ("ot_aarogya", "OT_COORDINATOR"),
        ("icu_aarogya", "ICU_STAFF"),
        ("pharmacy_aarogya", "PHARMACIST"),
        ("lab_aarogya", "LAB_TECH"),
        ("radiology_aarogya", "RADIOLOGIST"),
    ]

    tokens = {}
    for uname, expected_role in roles_to_test:
        st, _, raw = http_req("POST", f"{BASE}/auth/login", {"username": uname, "password": PASSWORD, "tenantId": TENANT_ID})
        if st == 200:
            d = json_body(raw) or {}
            tok = d.get("accessToken")
            user_roles = d.get("user", {}).get("roles") or d.get("roles") or []
            tokens[uname] = tok
            has_role = expected_role in [str(r).upper() for r in user_roles]
            rec(f"Login {uname}", bool(tok) and has_role, f"HTTP 200 roles={user_roles}")
        else:
            rec(f"Login {uname}", False, f"HTTP {st}")

    admin_tok = tokens.get("admin_aarogya")
    rec_tok = tokens.get("reception_aarogya")
    pharm_tok = tokens.get("pharmacy_aarogya")
    lab_tok = tokens.get("lab_aarogya")

    # Fallback branch lookup from authenticated branches endpoint if public endpoint omitted branchId
    if branch_id is None and admin_tok:
        st_b, _, raw_b = http_req("GET", f"{BASE}/auth/admin/branches?tenantId={TENANT_ID}", token=admin_tok)
        b_list = json_body(raw_b) if st_b == 200 else None
        if isinstance(b_list, list) and b_list:
            branch_id = b_list[0].get("id")

    # 3. Module Read APIs (as admin_aarogya)
    admin_checks = [
        ("Auth /auth/entitlements", f"{BASE}/auth/entitlements"),
        ("Org /auth/admin/branches", f"{BASE}/auth/admin/branches?tenantId={TENANT_ID}"),
        ("Org /auth/admin/departments", f"{BASE}/auth/admin/departments?branchId={branch_id}"),
        ("Org /auth/admin/roles", f"{BASE}/auth/admin/roles?tenantId={TENANT_ID}"),
        ("Org /auth/admin/users", f"{BASE}/auth/admin/users?tenantId={TENANT_ID}&page=0&size=20"),
        ("Org /auth/admin/queue-settings", f"{BASE}/auth/admin/queue-settings?tenantId={TENANT_ID}"),
        ("Patients /patients/search", f"{BASE}/patients/search?q=&page=0&size=20"),
        ("Patients /patients/config", f"{BASE}/patients/config"),
        ("Patients /patients/duplicates", f"{BASE}/patients/duplicates"),
        ("Queue /queue/summary/today", f"{BASE}/queue/summary/today"),
        ("Queue /queue/timings", f"{BASE}/queue/timings?doctorId={doctor_id}"),
        (f"Queue /queue/doctors/{doctor_id}/today", f"{BASE}/queue/doctors/{doctor_id}/today"),
        ("Billing /billing/ledger", f"{BASE}/billing/ledger"),
        ("IPD /ipd/beds/board", f"{BASE}/ipd/beds/board"),
        ("IPD /ipd/beds/available", f"{BASE}/ipd/beds/available"),
        ("IPD /ipd/theatres", f"{BASE}/ipd/theatres"),
        ("Pharmacy /pharmacy/drugs", f"{BASE}/pharmacy/drugs?page=0&size=20"),
        ("Pharmacy /pharmacy/stock/locations", f"{BASE}/pharmacy/stock/locations"),
        ("Pharmacy /pharmacy/stock", f"{BASE}/pharmacy/stock?page=0&size=20"),
        ("Pharmacy /pharmacy/dispense/queue", f"{BASE}/pharmacy/dispense/queue?page=0&size=20"),
        ("Pharmacy /pharmacy/alerts", f"{BASE}/pharmacy/alerts"),
        ("Lab /lab/worklist", f"{BASE}/lab/worklist"),
        ("Radiology /radiology/orders", f"{BASE}/radiology/orders?status=ORDERED"),
        ("Inventory /inventory/procurement/vendors", f"{BASE}/inventory/procurement/vendors"),
        ("Inventory /inventory/procurement/purchase-requests", f"{BASE}/inventory/procurement/purchase-requests"),
        ("Inventory /inventory/procurement/purchase-orders", f"{BASE}/inventory/procurement/purchase-orders"),
        ("Inventory /inventory/biomedical-assets", f"{BASE}/inventory/biomedical-assets?branchId={branch_id}"),
        ("HR /hr/staff", f"{BASE}/hr/staff?activeOnly=false"),
        ("HR /hr/payroll/runs", f"{BASE}/hr/payroll/runs"),
        ("HR /hr/attendance/summary", f"{BASE}/hr/attendance/summary"),
        ("HR /hr/attendance/logs", f"{BASE}/hr/attendance/logs"),
        ("HR /hr/attendance/templates", f"{BASE}/hr/attendance/templates"),
        ("TestBookings /test-bookings", f"{BASE}/test-bookings?source=DIRECT"),
    ]

    patient_id_sample = None
    patient_sample_obj = None
    for label, url in admin_checks:
        if ("branchId=None" in url) or ("doctorId=None" in url) or ("/None/" in url):
            rec(label, False, "Missing discovered branchId or doctorId")
            continue
        st, _, raw = http_req("GET", url, token=admin_tok)
        ok = st == 200
        if ok and "/patients/search" in url:
            pdata = json_body(raw)
            items = pdata.get("content") if isinstance(pdata, dict) else pdata
            if isinstance(items, list) and items:
                patient_id_sample = items[0].get("id")
                patient_sample_obj = items[-1]
        rec(label, ok, f"HTTP {st} ({len(raw)} bytes)")

    if patient_id_sample:
        st, _, raw = http_req("GET", f"{BASE}/emr/encounters/patient/{patient_id_sample}", token=admin_tok)
        rec("EMR /emr/encounters/patient/{id}", st == 200, f"HTTP {st} ({len(raw)} bytes)")
        st, _, raw = http_req("GET", f"{BASE}/patients/{patient_id_sample}", token=admin_tok)
        rec("Patient detail /patients/{id}", st == 200, f"HTTP {st}")

    report_reads = [
        ("Reports /reports/bed-occupancy", f"{BASE}/reports/bed-occupancy"),
        ("Reports /reports/revenue-summary JSON", f"{BASE}/reports/revenue-summary?format=json"),
        ("Reports /reports/opd-statistics", f"{BASE}/reports/opd-statistics"),
        ("Reports /reports/pharmacy-stock-alert", f"{BASE}/reports/pharmacy-stock-alert"),
    ]
    if SKIP_REPORTS:
        for label, _ in report_reads:
            skip(label, "SKIP_REPORTS=1")
        for fmt in ("PDF", "EXCEL"):
            skip(f"Reports export {fmt}", "SKIP_REPORTS=1")
    else:
        for label, url in report_reads:
            st, _, raw = http_req("GET", url, token=admin_tok)
            rec(label, st == 200, f"HTTP {st} ({len(raw)} bytes)")
        for fmt, magic in [("pdf", b"%PDF"), ("excel", b"PK")]:
            st, ct, raw = http_req("GET", f"{BASE}/reports/revenue-summary?format={fmt}", token=admin_tok)
            rec(f"Reports export {fmt.upper()}", st == 200 and raw.startswith(magic), f"HTTP {st} ct={ct} bytes={len(raw)}")

    # 4. RBAC Isolation Checks
    rbac_blocks = [
        ("RBAC: admin blocked from /auth/superadmin/tenants", f"{BASE}/auth/superadmin/tenants", admin_tok),
        ("RBAC: reception blocked from /pharmacy/drugs", f"{BASE}/pharmacy/drugs", rec_tok),
        ("RBAC: reception blocked from /auth/superadmin/tenants", f"{BASE}/auth/superadmin/tenants", rec_tok),
        ("RBAC: lab blocked from /billing/ledger", f"{BASE}/billing/ledger", lab_tok),
        ("RBAC: pharmacy blocked from /lab/worklist", f"{BASE}/lab/worklist", pharm_tok),
        ("RBAC: unauthenticated blocked from /patients/search", f"{BASE}/patients/search?q=", None),
    ]
    for label, url, tok in rbac_blocks:
        st, _, _ = http_req("GET", url, token=tok)
        expected = (401, 403) if tok is None else (403,)
        rec(label, st in expected, f"HTTP {st}")

    # 5. Live Safe Write -> Read -> Cancel Roundtrip on Public Queue Token
    if doctor_id is None or branch_id is None:
        skip("Queue Roundtrip: Issue token", "No doctor or branch discovered for queue check")
    else:
        st_doc, _, raw_doc = http_req("GET", f"{BASE}/public/queue/doctors/{doctor_id}/status")
        if st_doc == 200:
            doc_status = json_body(raw_doc) or {}
            open_sess = [s for s in doc_status.get("sessions", []) if s.get("canIssueToken")]
            if not open_sess:
                skip("Queue Roundtrip: Issue token", f"No open OPD session for doctorId={doctor_id} right now")
            elif not patient_sample_obj:
                skip("Queue Roundtrip: Issue token", "No sample patient available")
            else:
                sess_id = open_sess[0]["id"]
                uhid = patient_sample_obj.get("uhid")
                phone = str(patient_sample_obj.get("phone") or "+910000021001")
                phone_last4 = "".join(c for c in phone if c.isdigit())[-4:]
                issue_payload = {
                    "branchId": str(branch_id),
                    "doctorId": doctor_id,
                    "sessionId": sess_id,
                    "patientUhid": uhid,
                    "phoneLast4": phone_last4,
                    "chiefComplaint": "Automated E2E verification test",
                }
                st_i, _, raw_i = http_req("POST", f"{BASE}/public/queue/tokens", issue_payload)
                if st_i in (200, 201):
                    issued = json_body(raw_i) or {}
                    tid = issued.get("token", {}).get("id")
                    rec("Queue Roundtrip: Issue token", bool(tid), f"HTTP {st_i} tokenId={tid} formatted={issued.get('token', {}).get('formattedToken')}")
                    if tid:
                        st_c, _, _ = http_req("POST", f"{BASE}/public/queue/cancel", {"tokenId": tid, "uhid": uhid, "phoneLast4": phone_last4})
                        rec("Queue Roundtrip: Cancel token", st_c == 200, f"HTTP {st_c}")
                else:
                    rec("Queue Roundtrip: Issue token", False, f"HTTP {st_i} {raw_i[:200]}")
        else:
            rec(f"Queue Roundtrip: Doctor {doctor_id} status", False, f"HTTP {st_doc}")

    passed = sum(1 for r in results if r[1] == "PASS")
    skipped = sum(1 for r in results if r[1] == "SKIP")
    failed_items = [r for r in results if r[1] == "FAIL"]
    print(f"\nSUMMARY: {passed} passed / {skipped} skipped / {len(failed_items)} failed (total {len(results)})")
    if failed_items:
        for r in failed_items:
            print("FAILED:", r)
        sys.exit(1)


if __name__ == "__main__":
    main()
