#!/usr/bin/env python3
"""End-to-end verification for Test Appointments / Diagnostic Bookings (MVP).

Usage:
  API_BASE_URL=http://127.0.0.1:8080 SERVER_LOG_PATH=path/to/server.log \
    DEMO_STAFF_PASSWORD=... SEED_DEMO_PASSWORD=... \
    python scripts/verify_test_bookings.py
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.environ.get("API_BASE_URL", "http://localhost:8080").rstrip("/")
LOG_PATH = os.environ.get("SERVER_LOG_PATH", "")
OTP_DEMO_CODE = os.environ.get("OTP_DEMO_CODE", "").strip()

AAROGYA_SLUG = os.environ.get("AAROGYA_SLUG", "aarogya-demo")
CITYCARE_SLUG = os.environ.get("CITYCARE_SLUG", "citycare-demo")

PATIENT_A_UHID = os.environ.get("PATIENT_A_UHID", "NEW2026000001")
PATIENT_A_PHONE = os.environ.get("PATIENT_A_PHONE", "+910000011017")
PATIENT_B_UHID = os.environ.get("PATIENT_B_UHID", "SLK2026000009")
PATIENT_B_PHONE = os.environ.get("PATIENT_B_PHONE", "+910000011009")
CITYCARE_PATIENT_UHID = os.environ.get("CITYCARE_PATIENT_UHID", "CCB2026000001")
CITYCARE_PATIENT_PHONE = os.environ.get("CITYCARE_PATIENT_PHONE", "+910000022101")

STAFF_PASS = os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
CITYCARE_PASS = os.environ.get("CITYCARE_ADMIN_PASSWORD") or os.environ.get("SEED_DEMO_PASSWORD") or STAFF_PASS

IST = timezone(timedelta(hours=5, minutes=30))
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


def extract_otp(uhid, slug, offset):
    if OTP_DEMO_CODE:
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


def login_patient(slug, uhid, phone):
    off = read_log_offset()
    st_r, _ = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    if st_r == 429:
        print(f"[WAIT] OTP cooldown for {uhid} on {slug}; waiting 61s and retrying...", flush=True)
        time.sleep(61)
        off = read_log_offset()
        st_r, _ = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    otp = extract_otp(uhid, slug, off)
    if st_r != 200 or not otp:
        return None
    st_v, raw_v = http_req("POST", f"/public/h/{slug}/patient/otp/verify", {"uhid": uhid, "phone": phone, "otp": otp})
    if st_v != 200:
        return None
    return json.loads(raw_v).get("accessToken")


def login_staff(username, password, tenant_id):
    st, raw = http_req("POST", "/auth/login", {"username": username, "password": password, "tenantId": tenant_id})
    if st != 200:
        return None, None
    data = json.loads(raw)
    return data.get("accessToken"), data.get("user")


def to_numeric_id(uuid_str, uhid):
    if uhid == "MUM2026000001":
        return 1
    return (int(uuid_str.replace("-", "")[:8], 16) % 900_000_000) + 1000


def main():
    today_ist = datetime.now(IST).date()
    book_date = (today_ist + timedelta(days=2)).isoformat()
    yesterday_ist = (today_ist - timedelta(days=1)).isoformat()
    too_far_ist = (today_ist + timedelta(days=31)).isoformat()
    cap_test_date = (today_ist + timedelta(days=25)).isoformat()

    token_a = login_patient(AAROGYA_SLUG, PATIENT_A_UHID, PATIENT_A_PHONE)
    token_b = login_patient(AAROGYA_SLUG, PATIENT_B_UHID, PATIENT_B_PHONE)
    token_cc = login_patient(CITYCARE_SLUG, CITYCARE_PATIENT_UHID, CITYCARE_PATIENT_PHONE)
    rec("Setup: Patient logins (A, B, CityCare)", bool(token_a and token_b and token_cc),
        f"A={bool(token_a)} B={bool(token_b)} CC={bool(token_cc)}")

    admin_a, _ = login_staff("admin_aarogya", STAFF_PASS, 30002)
    doc_a, doc_user = login_staff("dr_ananya_mukherjee", STAFF_PASS, 30002)
    lab_a, _ = login_staff("lab_aarogya", STAFF_PASS, 30002)
    rad_a, _ = login_staff("radiology_aarogya", STAFF_PASS, 30002)
    admin_cc, _ = login_staff("admin_citycare", CITYCARE_PASS, 30003)
    rec("Setup: Staff logins", bool(admin_a and doc_a and lab_a and rad_a and admin_cc),
        f"adminA={bool(admin_a)} docA={bool(doc_a)} labA={bool(lab_a)} radA={bool(rad_a)} adminCC={bool(admin_cc)}")

    if not (token_a and token_b and token_cc and admin_a and doc_a and admin_cc):
        print("Aborting due to failed setup logins.")
        sys.exit(1)

    # Fetch catalogs for Aarogya and CityCare
    st_cat_a, raw_cat_a = http_req("GET", "/patient/tests/catalog", token=token_a, slug=AAROGYA_SLUG)
    cat_a = json.loads(raw_cat_a) if st_cat_a == 200 else []
    st_cat_cc, raw_cat_cc = http_req("GET", "/patient/tests/catalog", token=token_cc, slug=CITYCARE_SLUG)
    cat_cc = json.loads(raw_cat_cc) if st_cat_cc == 200 else []

    lab_cat_a = next((c for c in cat_a if c.get("department") == "LAB"), None)
    pkg_cat_a = next((c for c in cat_a if c.get("category") == "FULL_BODY_PACKAGE"), None) or lab_cat_a
    cc_cat_item = cat_cc[0] if cat_cc else None
    rec("Setup: Catalogs loaded", bool(lab_cat_a and pkg_cat_a and cc_cat_item),
        f"aarogya={len(cat_a)}, citycare={len(cat_cc)}")

    # 1. Patient A books a direct test and receives a token
    st_book, raw_book = http_req(
        "POST",
        "/patient/tests/bookings",
        {"catalogId": lab_cat_a["id"], "bookingDate": book_date, "notes": "Verify script direct test"},
        token=token_a,
        slug=AAROGYA_SLUG,
    )
    booking_a = json.loads(raw_book) if st_book == 201 else {}
    rec(
        "1. Patient books direct test and receives token",
        st_book == 201 and bool(booking_a.get("tokenNumber")) and booking_a.get("source") == "DIRECT"
        and booking_a.get("paymentNote") == "Pay at the counter",
        f"HTTP {st_book} id={booking_a.get('id')} token={booking_a.get('tokenNumber')}",
    )

    # 2. Direct booking appears in staff "Direct bookings" and NOT in "Doctor referrals"
    st_dir, raw_dir = http_req("GET", f"/test-bookings?source=DIRECT&date={book_date}", token=admin_a)
    st_ref, raw_ref = http_req("GET", f"/test-bookings?source=DOCTOR_REFERRAL&date={book_date}", token=admin_a)
    dir_ids = {b.get("id") for b in (json.loads(raw_dir) if st_dir == 200 else [])}
    ref_ids = {b.get("id") for b in (json.loads(raw_ref) if st_ref == 200 else [])}
    rec(
        "2. Direct booking appears in Direct tab and NOT Doctor referrals tab",
        st_dir == 200 and st_ref == 200 and booking_a.get("id") in dir_ids and booking_a.get("id") not in ref_ids,
        f"in_direct={booking_a.get('id') in dir_ids}, in_referrals={booking_a.get('id') in ref_ids}",
    )

    # 3. Doctor-referred test (created via existing /lab/orders flow) appears in Doctor referrals and NOT Direct bookings
    st_pa_search, raw_pa_search = http_req("GET", f"/patients/search?q={PATIENT_A_UHID}&page=0&size=5", token=admin_a)
    pa_uuid = (json.loads(raw_pa_search).get("content") or [{}])[0].get("id")
    pa_num = to_numeric_id(pa_uuid, PATIENT_A_UHID)

    # Discover existing lab order's testId via barcode ARG300021001 or default 1
    st_lo_ex, raw_lo_ex = http_req("GET", "/lab/orders/barcode/ARG300021001", token=admin_a)
    test_master_id = json.loads(raw_lo_ex).get("testId", 1) if st_lo_ex == 200 else 1

    st_doc_ord, raw_doc_ord = http_req(
        "POST",
        "/lab/orders",
        {
            "encounterId": 1,
            "patientId": pa_num,
            "testId": test_master_id,
            "priority": "ROUTINE",
            "orderedBy": doc_user["id"],
            "clinicalInfo": "Verify doctor referral test booking",
        },
        token=doc_a,
    )
    doc_lab_order = json.loads(raw_doc_ord) if st_doc_ord == 201 else {}
    st_ref_today, raw_ref_today = http_req(
        "GET", f"/test-bookings?source=DOCTOR_REFERRAL&date={today_ist.isoformat()}", token=doc_a
    )
    st_dir_today, raw_dir_today = http_req(
        "GET", f"/test-bookings?source=DIRECT&date={today_ist.isoformat()}", token=admin_a
    )
    ref_rows = json.loads(raw_ref_today) if st_ref_today == 200 else []
    dir_today_ids = {b.get("id") for b in (json.loads(raw_dir_today) if st_dir_today == 200 else [])}
    matched_ref = next((b for b in ref_rows if b.get("labOrderId") == doc_lab_order.get("id")), None)
    rec(
        "3. Doctor-referred test appears in Doctor referrals (read-only for doctor) and NOT Direct bookings",
        st_doc_ord == 201 and matched_ref is not None and matched_ref.get("id") not in dir_today_ids
        and matched_ref.get("referredByDoctorId") == doc_user["id"],
        f"labOrderId={doc_lab_order.get('id')} referralBookingId={matched_ref.get('id') if matched_ref else None}",
    )

    # 4. Patient A cannot see or cancel Patient B's booking (using real ids)
    st_b_book, raw_b_book = http_req(
        "POST",
        "/patient/tests/bookings",
        {"catalogId": lab_cat_a["id"], "bookingDate": book_date},
        token=token_b,
        slug=AAROGYA_SLUG,
    )
    booking_b = json.loads(raw_b_book) if st_b_book == 201 else {}
    st_a_list, raw_a_list = http_req("GET", "/patient/tests/bookings", token=token_a, slug=AAROGYA_SLUG)
    a_booking_ids = {b.get("id") for b in (json.loads(raw_a_list).get("bookings", []) if st_a_list == 200 else [])}
    st_a_cancel_b, _ = http_req(
        "POST", f"/patient/tests/bookings/{booking_b.get('id')}/cancel", {}, token=token_a, slug=AAROGYA_SLUG
    )
    rec(
        "4. Patient A cannot see or cancel Patient B's real booking",
        st_b_book == 201 and booking_b.get("id") not in a_booking_ids and st_a_cancel_b in (403, 404),
        f"in_A_list={booking_b.get('id') in a_booking_ids}, cancel_HTTP={st_a_cancel_b}",
    )

    # 5. Staff of CityCare cannot see Aarogya's booking, and CityCare patient cannot see or cancel it
    st_cc_staff_dir, raw_cc_staff_dir = http_req("GET", f"/test-bookings?source=DIRECT&date={book_date}", token=admin_cc)
    cc_staff_ids = {b.get("id") for b in (json.loads(raw_cc_staff_dir) if st_cc_staff_dir == 200 else [])}
    st_cc_checkin_a, _ = http_req("POST", f"/test-bookings/{booking_a.get('id')}/check-in", {}, token=admin_cc)
    st_cc_pt_list, raw_cc_pt_list = http_req("GET", "/patient/tests/bookings", token=token_cc, slug=CITYCARE_SLUG)
    cc_pt_ids = {b.get("id") for b in (json.loads(raw_cc_pt_list).get("bookings", []) if st_cc_pt_list == 200 else [])}
    st_cc_pt_cancel, _ = http_req(
        "POST", f"/patient/tests/bookings/{booking_a.get('id')}/cancel", {}, token=token_cc, slug=CITYCARE_SLUG
    )
    rec(
        "5. Other-hospital staff and patient cannot see or touch Aarogya booking",
        booking_a.get("id") not in cc_staff_ids and st_cc_checkin_a in (403, 404)
        and booking_a.get("id") not in cc_pt_ids and st_cc_pt_cancel in (403, 404),
        f"staff_checkin={st_cc_checkin_a}, pt_cancel={st_cc_pt_cancel}",
    )

    # 6. Booking with another hospital's catalog test id fails
    st_cross_cat, _ = http_req(
        "POST",
        "/patient/tests/bookings",
        {"catalogId": cc_cat_item["id"], "bookingDate": book_date},
        token=token_a,
        slug=AAROGYA_SLUG,
    )
    rec("6. Booking with another hospital's catalog test id fails (404)", st_cross_cat == 404, f"HTTP {st_cross_cat}")

    # 7a & 7b. Past date and date > 30 days ahead rejected
    st_past, _ = http_req(
        "POST", "/patient/tests/bookings", {"catalogId": lab_cat_a["id"], "bookingDate": yesterday_ist},
        token=token_a, slug=AAROGYA_SLUG,
    )
    st_far, _ = http_req(
        "POST", "/patient/tests/bookings", {"catalogId": lab_cat_a["id"], "bookingDate": too_far_ist},
        token=token_a, slug=AAROGYA_SLUG,
    )
    rec("7a. Past date rejected (400)", st_past == 400, f"HTTP {st_past}")
    rec("7b. Date > 30 days ahead rejected (400)", st_far == 400, f"HTTP {st_far}")

    # 7c. Daily capacity (default 50 per department) enforced — book on HEALTH_CHECKUP on cap_test_date via walk-in/patient
    # Count existing on cap_test_date for pkg_cat_a["department"], fill to 50, verify 51st fails 409
    st_ex_cap, raw_ex_cap = http_req(
        "GET", f"/test-bookings?source=DIRECT&date={cap_test_date}&department={pkg_cat_a['department']}", token=admin_a
    )
    existing_active = [
        b for b in (json.loads(raw_ex_cap) if st_ex_cap == 200 else []) if b.get("status") != "CANCELLED"
    ]
    to_fill = max(0, 50 - len(existing_active))
    created_fill_ids = []
    fill_ok = True
    for _ in range(to_fill):
        st_f, raw_f = http_req(
            "POST",
            "/patient/tests/bookings",
            {"catalogId": pkg_cat_a["id"], "bookingDate": cap_test_date},
            token=token_a,
            slug=AAROGYA_SLUG,
        )
        if st_f != 201:
            fill_ok = False
            break
        created_fill_ids.append(json.loads(raw_f).get("id"))
    st_over_cap, _ = http_req(
        "POST",
        "/patient/tests/bookings",
        {"catalogId": pkg_cat_a["id"], "bookingDate": cap_test_date},
        token=token_a,
        slug=AAROGYA_SLUG,
    )
    rec(
        "7c. Booking over daily capacity (50) rejected with 409",
        fill_ok and st_over_cap == 409,
        f"filled={len(created_fill_ids)}, 51st_HTTP={st_over_cap}",
    )

    # 8. Check-in booking_a, then confirm patient cancel after check-in is rejected (409)
    st_ci, raw_ci = http_req("POST", f"/test-bookings/{booking_a.get('id')}/check-in", {}, token=lab_a)
    ci_row = json.loads(raw_ci) if st_ci == 200 else {}
    st_cancel_after_ci, _ = http_req(
        "POST", f"/patient/tests/bookings/{booking_a.get('id')}/cancel", {}, token=token_a, slug=AAROGYA_SLUG
    )
    rec(
        "8. Cancelling after check-in is rejected (409) and direct check-in links labOrder",
        st_ci == 200 and bool(ci_row.get("labOrderId")) and st_cancel_after_ci == 409,
        f"checkIn={st_ci} labOrderId={ci_row.get('labOrderId')} cancelAfter={st_cancel_after_ci}",
    )

    # 9. Cross-token & role isolation
    st_pt_on_staff, _ = http_req("GET", "/test-bookings?source=DIRECT", token=token_a, slug=AAROGYA_SLUG)
    st_staff_on_pt, _ = http_req("GET", "/patient/tests/bookings", token=admin_a)
    st_doc_walkin, _ = http_req(
        "POST", "/test-bookings", {"uhid": PATIENT_A_UHID, "catalogId": lab_cat_a["id"], "bookingDate": book_date}, token=doc_a
    )
    st_lab_on_rad, _ = http_req("GET", "/test-bookings?source=DIRECT&department=RADIOLOGY", token=lab_a)
    rec("9a. Patient token blocked on staff /test-bookings (403)", st_pt_on_staff == 403, f"HTTP {st_pt_on_staff}")
    rec("9b. Staff token blocked on /patient/tests/bookings (403)", st_staff_on_pt == 403, f"HTTP {st_staff_on_pt}")
    rec("9c. Doctor blocked from walk-in POST /test-bookings (403)", st_doc_walkin == 403, f"HTTP {st_doc_walkin}")
    rec("9d. LAB_TECH blocked from RADIOLOGY filter (403)", st_lab_on_rad == 403, f"HTTP {st_lab_on_rad}")

    # Clean up test capacity bookings & doctor referral test artifacts cleanly via cancel
    for cid in created_fill_ids:
        http_req("POST", f"/patient/tests/bookings/{cid}/cancel", {}, token=token_a, slug=AAROGYA_SLUG)
    if booking_b.get("id"):
        http_req("POST", f"/patient/tests/bookings/{booking_b.get('id')}/cancel", {}, token=token_b, slug=AAROGYA_SLUG)
    if booking_a.get("id"):
        http_req("POST", f"/test-bookings/{booking_a.get('id')}/cancel", {}, token=admin_a)
    if matched_ref and matched_ref.get("id"):
        http_req("POST", f"/test-bookings/{matched_ref.get('id')}/cancel", {}, token=admin_a)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} passed, {total - passed} failed")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
