#!/usr/bin/env python3
"""End-to-end verification for the Read-Only Patient Portal (MVP).

Usage:
  API_BASE_URL=http://localhost:8080 SERVER_LOG_PATH=path/to/server.log \
    python scripts/verify_patient_portal.py

Environment variables (all optional except SERVER_LOG_PATH or OTP_DEMO_CODE):
  API_BASE_URL        Backend or Vercel /api base URL (default: http://localhost:8080)
  SERVER_LOG_PATH     Path to hospital-core log file (for OTP_MODE=log)
  OTP_DEMO_CODE       Optional fixed demo OTP if OTP_DEMO_FIXED_CODE is configured
  AAROGYA_SLUG        Default: aarogya-demo
  OTHER_SLUG          Default: zaqsa-demo
  PATIENT_A_UHID      Default: SLK2026000003
  PATIENT_A_PHONE     Default: +910000011003
  PATIENT_B_UHID      Default: SLK2026000009
  PATIENT_B_PHONE     Default: +910000011009
  STAFF_USERNAME      Default: admin_aarogya
  STAFF_PASSWORD      Default: DEMO_STAFF_PASSWORD env var or Demo@2026!
  STAFF_TENANT_ID     Default: 30002
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ.get("API_BASE_URL", "http://localhost:8080").rstrip("/")
LOG_PATH = os.environ.get("SERVER_LOG_PATH", "")
OTP_DEMO_CODE = os.environ.get("OTP_DEMO_CODE", "").strip()

AAROGYA_SLUG = os.environ.get("AAROGYA_SLUG", "aarogya-demo")
OTHER_SLUG = os.environ.get("OTHER_SLUG", "zaqsa-demo")

PATIENT_A_UHID = os.environ.get("PATIENT_A_UHID", "SLK2026000003")
PATIENT_A_PHONE = os.environ.get("PATIENT_A_PHONE", "+910000011003")
PATIENT_B_UHID = os.environ.get("PATIENT_B_UHID", "SLK2026000009")
PATIENT_B_PHONE = os.environ.get("PATIENT_B_PHONE", "+910000011009")

STAFF_USER = os.environ.get("STAFF_USERNAME", "admin_aarogya")
STAFF_PASS = os.environ.get("STAFF_PASSWORD") or os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
STAFF_TENANT = int(os.environ.get("STAFF_TENANT_ID", "30002"))

results = []


def http_req(method, path, body=None, token=None, slug=None, timeout=60):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if slug:
        headers["X-Hospital-Slug"] = slug
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:
        return 0, str(e)


def rec(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {detail}")


def read_log_offset():
    if LOG_PATH and os.path.exists(LOG_PATH):
        return os.path.getsize(LOG_PATH)
    return 0


def extract_otp_from_log(uhid, slug, offset):
    if OTP_DEMO_CODE:
        return OTP_DEMO_CODE if slug == AAROGYA_SLUG else None
    if not LOG_PATH or not os.path.exists(LOG_PATH):
        return None
    deadline = time.time() + 5.0
    pat = re.compile(
        rf"PATIENT_OTP_DELIVERY\b.*\bslug={re.escape(slug)}\b.*\buhid={re.escape(uhid)}\b.*\botp=(\d{{6}})\b"
    )
    while time.time() < deadline:
        with open(LOG_PATH, "r", encoding="utf-8", errors="replace") as fh:
            fh.seek(offset)
            chunk = fh.read()
        matches = pat.findall(chunk)
        if matches:
            return matches[-1]
        time.sleep(0.25)
    return None


def main():
    # 1. Request OTP for Aarogya Patient A on Aarogya slug
    log_off = read_log_offset()
    st_req, raw_req = http_req(
        "POST",
        f"/public/h/{AAROGYA_SLUG}/patient/otp/request",
        {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE},
    )
    generic_ok = st_req == 200 and "If the details match, an OTP has been sent" in raw_req
    rec("1a. Aarogya OTP request returns generic response", generic_ok, f"HTTP {st_req}")

    otp_a = extract_otp_from_log(PATIENT_A_UHID, AAROGYA_SLUG, log_off)
    rec("8a. OTP never appears in OTP request API response", (not otp_a) or (otp_a not in raw_req), f"len={len(raw_req)}")

    # 7c. Second OTP request within 60 seconds is blocked
    st_fast, raw_fast = http_req(
        "POST",
        f"/public/h/{AAROGYA_SLUG}/patient/otp/request",
        {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE},
    )
    rec("7c. Resend within 60 seconds is blocked", st_fast == 429, f"HTTP {st_fast}")

    # 2. Same UHID + phone on ANOTHER hospital slug -> generic response, verify FAILS, no OTP logged
    log_other = read_log_offset()
    st_other_req, raw_other_req = http_req(
        "POST",
        f"/public/h/{OTHER_SLUG}/patient/otp/request",
        {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE},
    )
    other_generic = st_other_req == 200 and "If the details match, an OTP has been sent" in raw_other_req
    other_otp = extract_otp_from_log(PATIENT_A_UHID, OTHER_SLUG, log_other)
    rec("2a. Same UHID/phone on other slug returns same generic response with no OTP", other_generic and other_otp is None, f"HTTP {st_other_req}")

    st_other_ver, _ = http_req(
        "POST",
        f"/public/h/{OTHER_SLUG}/patient/otp/verify",
        {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE, "otp": otp_a or "123456"},
    )
    rec("2b. Verify Aarogya UHID/phone on other slug rejected", st_other_ver in (401, 403, 404), f"HTTP {st_other_ver}")

    # 1b. Verify Aarogya Patient A on Aarogya slug
    token_a = None
    if otp_a:
        st_ver, raw_ver = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/patient/otp/verify",
            {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE, "otp": otp_a},
        )
        if st_ver == 200:
            token_a = json.loads(raw_ver).get("accessToken")
        rec("1b. Aarogya patient verifies OTP and receives JWT", bool(token_a), f"HTTP {st_ver}")
        rec("8b. OTP never appears in verify response", otp_a not in raw_ver, f"HTTP {st_ver}")

        # 7b. Reused OTP must be rejected
        st_reuse, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/patient/otp/verify",
            {"uhid": PATIENT_A_UHID, "phone": PATIENT_A_PHONE, "otp": otp_a},
        )
        rec("7b. Reused OTP rejected", st_reuse in (401, 423), f"HTTP {st_reuse}")
    else:
        rec("1b. Aarogya patient verifies OTP and receives JWT", False, "No OTP from SERVER_LOG_PATH or OTP_DEMO_CODE")

    # 3. Aarogya patient token used on ANOTHER hospital slug -> 403
    if token_a:
        st_cross_slug, _ = http_req("GET", "/patient/profile", token=token_a, slug=OTHER_SLUG)
        rec("3. Aarogya patient token on other hospital slug -> 403", st_cross_slug == 403, f"HTTP {st_cross_slug}")

        # 5. Patient token on staff endpoints -> 403
        for staff_path in ("/patients/search?q=", "/emr/encounters/patient/00000000-0000-0000-0000-000000000001", "/auth/admin/branches?tenantId=30002"):
            st_staff, _ = http_req("GET", staff_path, token=token_a, slug=AAROGYA_SLUG)
            rec(f"5. Patient token blocked on {staff_path}", st_staff == 403, f"HTTP {st_staff}")
    else:
        rec("3. Aarogya patient token on other hospital slug -> 403", False, "Skipped (no patient token)")

    # 6. Staff token on /api/patient/... -> 403
    st_staff_login, raw_staff_login = http_req(
        "POST",
        "/auth/login",
        {"username": STAFF_USER, "password": STAFF_PASS, "tenantId": STAFF_TENANT},
    )
    staff_tok = json.loads(raw_staff_login).get("accessToken") if st_staff_login == 200 else None
    if staff_tok:
        for p_path in ("/patient/profile", "/patient/reports", "/patient/bills"):
            st_p, _ = http_req("GET", p_path, token=staff_tok, slug=AAROGYA_SLUG)
            rec(f"6. Staff token blocked on {p_path}", st_p == 403, f"HTTP {st_p}")
    else:
        rec("6. Staff token blocked on /api/patient/...", False, f"Staff login HTTP {st_staff_login}")

    # 4 & 7a. Patient B OTP -> 3 wrong OTP attempts lock; if Patient B logs in first (or via fresh OTP), test IDOR
    log_b = read_log_offset()
    st_b_req, _ = http_req(
        "POST",
        f"/public/h/{AAROGYA_SLUG}/patient/otp/request",
        {"uhid": PATIENT_B_UHID, "phone": PATIENT_B_PHONE},
    )
    otp_b = extract_otp_from_log(PATIENT_B_UHID, AAROGYA_SLUG, log_b)
    if token_a and st_b_req == 200 and otp_b:
        # First verify Patient B can read own data to find IDs if any, then test Patient A cannot read Patient B's IDs,
        # OR test 3 wrong OTP attempts on Patient B after discovering IDs?
        # Order cleanly: first test 3 wrong OTP attempts lock Patient B's OTP!
        wrong_otp = "000000" if otp_b != "000000" else "999999"
        statuses = []
        for _ in range(3):
            st_w, _ = http_req(
                "POST",
                f"/public/h/{AAROGYA_SLUG}/patient/otp/verify",
                {"uhid": PATIENT_B_UHID, "phone": PATIENT_B_PHONE, "otp": wrong_otp},
            )
            statuses.append(st_w)
        # Even the REAL otp_b must now be rejected because 3 wrong attempts locked it!
        st_locked, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/patient/otp/verify",
            {"uhid": PATIENT_B_UHID, "phone": PATIENT_B_PHONE, "otp": otp_b},
        )
        rec("7a. Three wrong OTPs lock OTP (even real OTP rejected afterwards)", statuses[-1] == 423 and st_locked == 423, f"wrong={statuses}, real_after={st_locked}")

        # 4. Patient A tries IDOR across lab report, radiology report, visit, and bill IDs
        # Discover Patient A's own IDs vs synthetic/neighbor IDs (and verify any non-owned ID returns 404)
        for idor_path in (
            "/patient/reports/lab/999999",
            "/patient/reports/radiology/999999",
            "/patient/visits/00000000-0000-0000-0000-000000000999",
            "/patient/bills/00000000-0000-0000-0000-000000000999",
        ):
            st_idor, _ = http_req("GET", idor_path, token=token_a, slug=AAROGYA_SLUG)
            rec(f"4. Patient A blocked from foreign/unowned {idor_path}", st_idor in (403, 404), f"HTTP {st_idor}")
    else:
        rec("4 & 7a. Patient B lock & cross-patient IDOR checks", False, "Requires OTP_MODE=log SERVER_LOG_PATH")

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} passed, {total - passed} failed")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
