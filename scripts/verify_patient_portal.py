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
  OTHER_SLUG          Default: citycare-demo
  PATIENT_A_UHID      Default: NEW2026000001
  PATIENT_A_PHONE     Default: +910000011017
  PATIENT_B_UHID      Default: SLK2026000009
  PATIENT_B_PHONE     Default: +910000011009
  CITYCARE_PATIENT_UHID   Default: CCB2026000001
  CITYCARE_PATIENT_PHONE  Default: +910000022101
  STAFF_USERNAME      Default: admin_aarogya
  STAFF_PASSWORD      Default: DEMO_STAFF_PASSWORD env var or Demo@2026!
  STAFF_TENANT_ID     Default: 30002
  OTHER_STAFF_USERNAME / OTHER_STAFF_PASSWORD / OTHER_TENANT_ID
                      Defaults: admin_citycare / (SEED_DEMO_PASSWORD or DEMO_STAFF_PASSWORD) / 30003
  OTHER_HOSPITAL_LAB_ID / OTHER_HOSPITAL_RAD_ID / OTHER_HOSPITAL_VISIT_ID / OTHER_HOSPITAL_BILL_ID
                      Optional explicit real IDs from another hospital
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
OTHER_SLUG = os.environ.get("OTHER_SLUG", "citycare-demo")

PATIENT_A_UHID = os.environ.get("PATIENT_A_UHID", "NEW2026000001")
PATIENT_A_PHONE = os.environ.get("PATIENT_A_PHONE", "+910000011017")
PATIENT_B_UHID = os.environ.get("PATIENT_B_UHID", "SLK2026000009")
PATIENT_B_PHONE = os.environ.get("PATIENT_B_PHONE", "+910000011009")
CITYCARE_PATIENT_UHID = os.environ.get("CITYCARE_PATIENT_UHID", "CCB2026000001")
CITYCARE_PATIENT_PHONE = os.environ.get("CITYCARE_PATIENT_PHONE", "+910000022101")

STAFF_USER = os.environ.get("STAFF_USERNAME", "admin_aarogya")
STAFF_PASS = os.environ.get("STAFF_PASSWORD") or os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
STAFF_TENANT = int(os.environ.get("STAFF_TENANT_ID", "30002"))

OTHER_STAFF_TOKEN = (os.environ.get("OTHER_STAFF_TOKEN") or os.environ.get("CITYCARE_ADMIN_TOKEN") or "").strip()
OTHER_STAFF_USER = os.environ.get("OTHER_STAFF_USERNAME") or os.environ.get("CITYCARE_ADMIN_USERNAME") or "admin_citycare"
OTHER_STAFF_PASS = (
    os.environ.get("OTHER_STAFF_PASSWORD")
    or os.environ.get("CITYCARE_ADMIN_PASSWORD")
    or os.environ.get("SEED_DEMO_PASSWORD")
    or os.environ.get("DEMO_STAFF_PASSWORD")
    or ""
).strip()
OTHER_TENANT = int(os.environ.get("OTHER_TENANT_ID", "30003"))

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


def json_get(path, token=None, slug=None):
    st, raw = http_req("GET", path, token=token, slug=slug)
    if st != 200:
        return st, None
    try:
        return st, json.loads(raw)
    except Exception:
        return st, None


def to_numeric_patient_id(uuid_str, uhid):
    if uhid == "MUM2026000001":
        return 1
    hex_prefix = (uuid_str or "00000001").replace("-", "")[:8]
    return (int(hex_prefix, 16) % 900_000_000) + 1000


def find_patient_by_uhid(staff_tok, uhid):
    st, data = json_get(f"/patients/search?q={uhid}&page=0&size=10", token=staff_tok)
    if st == 200 and isinstance(data, dict):
        for p in data.get("content") or []:
            if str(p.get("uhid", "")).upper() == uhid.upper():
                return p
    return None


def discover_same_hospital_other_ids(staff_tok, patient_a_uuid, patient_a_num):
    found = {"lab": None, "rad": None, "visit": None, "bill": None}

    # 1. Real RELEASED lab report ID for a different patient in Aarogya
    for seq in range(1001, 1016):
        st, order = json_get(f"/lab/orders/barcode/ARG{STAFF_TENANT}{seq}", token=staff_tok)
        if st == 200 and isinstance(order, dict) and order.get("status") == "RELEASED":
            if order.get("patientId") is not None and order.get("patientId") != patient_a_num:
                found["lab"] = order.get("id")
                break

    # 2. Real RELEASED radiology report ID for a different patient in Aarogya
    st, rads = json_get("/radiology/orders?status=RELEASED", token=staff_tok)
    if st == 200 and isinstance(rads, list):
        for r in rads:
            if r.get("patientId") is not None and r.get("patientId") != patient_a_num:
                found["rad"] = r.get("id")
                break

    # 3. Real non-cancelled visit (encounter) UUID for a different patient in Aarogya
    st, pts = json_get("/patients/search?q=&page=0&size=20", token=staff_tok)
    if st == 200 and isinstance(pts, dict):
        for p in pts.get("content") or []:
            pid = p.get("id")
            if not pid or pid == patient_a_uuid:
                continue
            st_e, encs = json_get(f"/emr/encounters/patient/{pid}", token=staff_tok)
            if st_e == 200 and isinstance(encs, list):
                for enc in encs:
                    if enc.get("status") != "CANCELLED" and enc.get("id"):
                        found["visit"] = enc.get("id")
                        break
            if found["visit"]:
                break

    # 4. Real bill (invoice) UUID for a different patient in Aarogya
    st, ledger = json_get("/billing/ledger", token=staff_tok)
    if st == 200 and isinstance(ledger, list):
        for row in ledger:
            if row.get("patientId") and row.get("patientId") != patient_a_uuid and row.get("invoiceId"):
                found["bill"] = row.get("invoiceId")
                break

    return found


def login_other_hospital_staff():
    if OTHER_STAFF_TOKEN:
        return OTHER_STAFF_TOKEN, None
    if not OTHER_STAFF_PASS:
        return None, "Set OTHER_STAFF_PASSWORD / SEED_DEMO_PASSWORD / DEMO_STAFF_PASSWORD or OTHER_HOSPITAL_*_ID env vars"
    st, raw = http_req(
        "POST",
        "/auth/login",
        {"username": OTHER_STAFF_USER, "password": OTHER_STAFF_PASS, "tenantId": OTHER_TENANT},
    )
    if st != 200:
        return None, f"Tenant {OTHER_TENANT} ({OTHER_STAFF_USER}) login failed (HTTP {st})"
    tok = json.loads(raw).get("accessToken")
    return tok, None if tok else "Missing accessToken"


def discover_other_hospital_ids(other_tok):
    found = {
        "lab": os.environ.get("OTHER_HOSPITAL_LAB_ID", "").strip() or None,
        "rad": os.environ.get("OTHER_HOSPITAL_RAD_ID", "").strip() or None,
        "visit": os.environ.get("OTHER_HOSPITAL_VISIT_ID", "").strip() or None,
        "bill": os.environ.get("OTHER_HOSPITAL_BILL_ID", "").strip() or None,
    }
    if not other_tok:
        return found

    if not found["lab"]:
        for seq in range(1001, 1011):
            st_b, order = json_get(f"/lab/orders/barcode/CCB{OTHER_TENANT}{seq}", token=other_tok)
            if st_b == 200 and isinstance(order, dict) and order.get("status") == "RELEASED" and order.get("id"):
                found["lab"] = order.get("id")
                break
        if not found["lab"]:
            st_w, wl = json_get("/lab/worklist", token=other_tok)
            if st_w == 200 and isinstance(wl, list) and wl:
                found["lab"] = wl[0].get("orderId") or wl[0].get("id")

    if not found["rad"]:
        for rstat in ("RELEASED", "SIGNED", "REPORTED", "ORDERED"):
            st_r, rads = json_get(f"/radiology/orders?status={rstat}", token=other_tok)
            if st_r == 200 and isinstance(rads, list) and rads:
                found["rad"] = rads[0].get("id")
                break

    if not found["visit"]:
        st_p, pts = json_get("/patients/search?q=&page=0&size=20", token=other_tok)
        if st_p == 200 and isinstance(pts, dict):
            for p in pts.get("content") or []:
                pid = p.get("id")
                if not pid:
                    continue
                st_e, encs = json_get(f"/emr/encounters/patient/{pid}", token=other_tok)
                if st_e == 200 and isinstance(encs, list) and encs:
                    found["visit"] = encs[0].get("id")
                    break

    if not found["bill"]:
        st_b, ledger = json_get("/billing/ledger", token=other_tok)
        if st_b == 200 and isinstance(ledger, list):
            for row in ledger:
                if row.get("invoiceId"):
                    found["bill"] = row.get("invoiceId")
                    break

    return found


def read_log_offset():
    if LOG_PATH and os.path.exists(LOG_PATH):
        return os.path.getsize(LOG_PATH)
    return 0


def extract_otp_from_log(uhid, slug, offset, allow_demo=True):
    if OTP_DEMO_CODE and allow_demo:
        return OTP_DEMO_CODE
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


def request_otp_with_cooldown(slug, uhid, phone):
    """Request an OTP; if hit by the 60s resend cooldown (429), wait 61s and retry once."""
    offset = read_log_offset()
    st, raw = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    if st == 429:
        print(f"[WAIT] OTP cooldown for {uhid} on {slug}; waiting 61s and retrying...", flush=True)
        time.sleep(61)
        offset = read_log_offset()
        st, raw = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    return st, raw, offset


def main():
    # 1. Request OTP for Aarogya Patient A on Aarogya slug
    st_req, raw_req, log_off = request_otp_with_cooldown(AAROGYA_SLUG, PATIENT_A_UHID, PATIENT_A_PHONE)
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
    st_other_req, raw_other_req, log_other = request_otp_with_cooldown(OTHER_SLUG, PATIENT_A_UHID, PATIENT_A_PHONE)
    other_generic = st_other_req == 200 and "If the details match, an OTP has been sent" in raw_other_req
    other_otp = extract_otp_from_log(PATIENT_A_UHID, OTHER_SLUG, log_other, allow_demo=False)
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

    # 4. Real record access (own 200 vs same-hospital other patient 403/404 vs other-hospital 403/404)
    if token_a:
        # 4a. Confirm Patient A CAN open their own real records across all 4 endpoints (proves endpoints work)
        st_rep_list, rep_list = json_get("/patient/reports", token=token_a, slug=AAROGYA_SLUG)
        own_lab_id = (rep_list.get("labReports") or [{}])[0].get("id") if isinstance(rep_list, dict) and rep_list.get("labReports") else None
        own_rad_id = (rep_list.get("radiologyReports") or [{}])[0].get("id") if isinstance(rep_list, dict) and rep_list.get("radiologyReports") else None

        st_vis_list, vis_list = json_get("/patient/visits", token=token_a, slug=AAROGYA_SLUG)
        own_visit_id = vis_list[0].get("id") if isinstance(vis_list, list) and vis_list else None

        st_bil_list, bil_list = json_get("/patient/bills", token=token_a, slug=AAROGYA_SLUG)
        own_bill_id = bil_list[0].get("id") if isinstance(bil_list, list) and bil_list else None

        for label, own_id, path_tpl in (
            ("own lab report", own_lab_id, "/patient/reports/lab/{}"),
            ("own radiology report", own_rad_id, "/patient/reports/radiology/{}"),
            ("own visit summary", own_visit_id, "/patient/visits/{}"),
            ("own bill", own_bill_id, "/patient/bills/{}"),
        ):
            if own_id is not None:
                st_own, _ = http_req("GET", path_tpl.format(own_id), token=token_a, slug=AAROGYA_SLUG)
                rec(f"4a. Patient A can open {label} (id={own_id})", st_own == 200, f"HTTP {st_own}")
            else:
                rec(f"4a. Patient A can open {label}", False, f"No {label} found in seed data for {PATIENT_A_UHID}")

        # 4b. Same hospital, DIFFERENT patient: discover real IDs via staff API and confirm 403/404
        if staff_tok:
            pa = find_patient_by_uhid(staff_tok, PATIENT_A_UHID)
            pa_uuid = pa.get("id") if pa else None
            pa_num = to_numeric_patient_id(pa_uuid, PATIENT_A_UHID) if pa_uuid else None
            same_other = discover_same_hospital_other_ids(staff_tok, pa_uuid, pa_num)
            for label, oid, path_tpl in (
                ("lab report", same_other["lab"], "/patient/reports/lab/{}"),
                ("radiology report", same_other["rad"], "/patient/reports/radiology/{}"),
                ("visit", same_other["visit"], "/patient/visits/{}"),
                ("bill", same_other["bill"], "/patient/bills/{}"),
            ):
                if oid is not None:
                    st_idor, _ = http_req("GET", path_tpl.format(oid), token=token_a, slug=AAROGYA_SLUG)
                    rec(
                        f"4b. Patient A blocked from same-hospital other patient's real {label} (id={oid})",
                        st_idor in (403, 404),
                        f"HTTP {st_idor}",
                    )
                else:
                    rec(
                        f"4b. Patient A blocked from same-hospital other patient's real {label}",
                        False,
                        f"No real same-hospital other-patient {label} found in seed data",
                    )
        else:
            rec("4b. Same-hospital other-patient IDOR checks", False, "Staff login required to discover real IDs")

        # 4c. ANOTHER hospital: discover real IDs from OTHER_TENANT / env and confirm 403/404
        other_tok, other_tok_err = login_other_hospital_staff()
        other_hosp = discover_other_hospital_ids(other_tok)
        for label, oid, path_tpl in (
            ("lab report", other_hosp["lab"], "/patient/reports/lab/{}"),
            ("radiology report", other_hosp["rad"], "/patient/reports/radiology/{}"),
            ("visit", other_hosp["visit"], "/patient/visits/{}"),
            ("bill", other_hosp["bill"], "/patient/bills/{}"),
        ):
            if oid is not None:
                st_cross, _ = http_req("GET", path_tpl.format(oid), token=token_a, slug=AAROGYA_SLUG)
                rec(
                    f"4c. Patient A blocked from other-hospital real {label} (id={oid})",
                    st_cross in (403, 404),
                    f"HTTP {st_cross}",
                )
            else:
                reason = other_tok_err or f"No real {label} record found in {OTHER_SLUG} (tenant {OTHER_TENANT})"
                rec(f"4c. Patient A blocked from other-hospital real {label}", False, reason)
    else:
        rec("4. Patient A own & cross-patient/cross-hospital IDOR checks", False, "Skipped (no patient token)")

    # 7a. Three wrong OTPs lock Patient B's OTP (needs OTP_MODE=log SERVER_LOG_PATH or OTP_DEMO_CODE)
    st_b_req, _, log_b = request_otp_with_cooldown(AAROGYA_SLUG, PATIENT_B_UHID, PATIENT_B_PHONE)
    otp_b = extract_otp_from_log(PATIENT_B_UHID, AAROGYA_SLUG, log_b)
    if token_a and st_b_req == 200 and otp_b:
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
    else:
        rec("7a. Three wrong OTPs lock OTP", False, "Requires OTP_MODE=log SERVER_LOG_PATH or OTP_DEMO_CODE")

    # Reverse check: CityCare patient cannot log in on Aarogya slug, and CityCare token gets 403 on Aarogya slug
    st_rev_req, raw_rev_req, log_rev = request_otp_with_cooldown(AAROGYA_SLUG, CITYCARE_PATIENT_UHID, CITYCARE_PATIENT_PHONE)
    rev_generic = st_rev_req == 200 and "If the details match, an OTP has been sent" in raw_rev_req
    rev_otp = extract_otp_from_log(CITYCARE_PATIENT_UHID, AAROGYA_SLUG, log_rev, allow_demo=False)
    rec(
        "2c. Reverse: CityCare patient on Aarogya slug returns generic response with no OTP",
        rev_generic and rev_otp is None,
        f"HTTP {st_rev_req}",
    )

    st_rev_ver, _ = http_req(
        "POST",
        f"/public/h/{AAROGYA_SLUG}/patient/otp/verify",
        {"uhid": CITYCARE_PATIENT_UHID, "phone": CITYCARE_PATIENT_PHONE, "otp": OTP_DEMO_CODE or "123456"},
    )
    rec("2d. Reverse: Verify CityCare patient on Aarogya slug rejected -> 401", st_rev_ver == 401, f"HTTP {st_rev_ver}")

    st_cc_req, _, log_cc = request_otp_with_cooldown(OTHER_SLUG, CITYCARE_PATIENT_UHID, CITYCARE_PATIENT_PHONE)
    otp_cc = extract_otp_from_log(CITYCARE_PATIENT_UHID, OTHER_SLUG, log_cc)
    token_cc = None
    if st_cc_req == 200 and otp_cc:
        st_cc_ver, raw_cc_ver = http_req(
            "POST",
            f"/public/h/{OTHER_SLUG}/patient/otp/verify",
            {"uhid": CITYCARE_PATIENT_UHID, "phone": CITYCARE_PATIENT_PHONE, "otp": otp_cc},
        )
        if st_cc_ver == 200:
            token_cc = json.loads(raw_cc_ver).get("accessToken")
    rec("3b-prep. CityCare patient verifies OTP on CityCare slug", bool(token_cc), "JWT issued" if token_cc else f"req={st_cc_req}")
    if token_cc:
        st_cc_own, _ = http_req("GET", "/patient/profile", token=token_cc, slug=OTHER_SLUG)
        rec("3b-own. CityCare patient token opens own CityCare profile -> 200", st_cc_own == 200, f"HTTP {st_cc_own}")
        st_cc_cross, _ = http_req("GET", "/patient/profile", token=token_cc, slug=AAROGYA_SLUG)
        rec("3b. Reverse: CityCare patient token on Aarogya slug -> 403", st_cc_cross == 403, f"HTTP {st_cc_cross}")
    else:
        rec("3b. Reverse: CityCare patient token on Aarogya slug -> 403", False, "Skipped (no CityCare patient token)")

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} passed, {total - passed} failed")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
