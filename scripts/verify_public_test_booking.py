#!/usr/bin/env python3
"""End-to-end verification for Public Guest Test Booking & Tracking.

Usage:
  API_BASE=http://127.0.0.1:8080 SERVER_LOG_PATH=path/to/server.log \
    DEMO_STAFF_PASSWORD="..." SEED_DEMO_PASSWORD="..." \
    python scripts/verify_public_test_booking.py
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = (os.environ.get("API_BASE") or os.environ.get("API_BASE_URL") or "http://127.0.0.1:8080").rstrip("/")
LOG_PATH = os.environ.get("SERVER_LOG_PATH", "")
OTP_DEMO_CODE = os.environ.get("OTP_DEMO_CODE", "").strip()

AAROGYA_SLUG = os.environ.get("AAROGYA_SLUG", "aarogya-demo")
CITYCARE_SLUG = os.environ.get("CITYCARE_SLUG", "citycare-demo")
STAFF_PASS_A = os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
STAFF_PASS_CC = os.environ.get("SEED_DEMO_PASSWORD") or STAFF_PASS_A

IST = timezone(timedelta(hours=5, minutes=30))
results = []


def http_req(method, path, body=None, token=None, headers_extra=None, timeout=60):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if headers_extra:
        headers.update(headers_extra)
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


def extract_guest_otp(slug, last4, offset):
    if OTP_DEMO_CODE:
        return OTP_DEMO_CODE
    if not LOG_PATH or not os.path.exists(LOG_PATH):
        return None
    deadline = time.time() + 5.0
    pat = re.compile(
        rf"PATIENT_OTP_DELIVERY\b.*\bslug={re.escape(slug)}\b.*\buhid=GUEST\b.*\bphone=\*+{re.escape(last4)}\b.*\botp=(\d{{6}})\b"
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


def request_guest_otp(slug, name, phone, headers_extra=None):
    off = read_log_offset()
    st, raw = http_req(
        "POST",
        f"/public/h/{slug}/tests/guest/otp",
        {"name": name, "phone": phone},
        headers_extra=headers_extra,
    )
    if st == 429:
        print(f"[WAIT] Guest OTP cooldown on {slug} for ****{phone[-4:]}; waiting 61s...", flush=True)
        time.sleep(61)
        off = read_log_offset()
        st, raw = http_req(
            "POST",
            f"/public/h/{slug}/tests/guest/otp",
            {"name": name, "phone": phone},
            headers_extra=headers_extra,
        )
    otp = extract_guest_otp(slug, phone[-4:], off)
    return st, raw, otp


def login_staff(username, password, tenant_id):
    st, raw = http_req("POST", "/auth/login", {"username": username, "password": password, "tenantId": tenant_id})
    if st != 200:
        return None
    return json.loads(raw).get("accessToken")


def main():
    today_ist = datetime.now(IST).date()
    tomorrow_ist = (today_ist + timedelta(days=1)).isoformat()
    day2_ist = (today_ist + timedelta(days=2)).isoformat()
    cap_date_ist = (today_ist + timedelta(days=18)).isoformat()
    past_ist = (today_ist - timedelta(days=1)).isoformat()
    far_ist = (today_ist + timedelta(days=35)).isoformat()

    created_aarogya_ids = []

    try:
        # Staff tokens for verification & cleanup
        rec_a = login_staff("reception_aarogya", STAFF_PASS_A, 30002)
        admin_cc = login_staff("admin_citycare", STAFF_PASS_CC, 30003)
        rec("Setup: Staff logins", bool(rec_a and admin_cc), f"recA={bool(rec_a)} adminCC={bool(admin_cc)}")
        if not (rec_a and admin_cc):
            sys.exit(1)

        # 4a. Public catalogs isolated by slug
        st_ca, raw_ca = http_req("GET", f"/public/h/{AAROGYA_SLUG}/tests/catalog")
        st_cc, raw_cc = http_req("GET", f"/public/h/{CITYCARE_SLUG}/tests/catalog")
        cat_a = json.loads(raw_ca).get("catalog", []) if st_ca == 200 else []
        cat_cc = json.loads(raw_cc).get("catalog", []) if st_cc == 200 else []
        a_ids = {c["id"] for c in cat_a}
        cc_ids = {c["id"] for c in cat_cc}
        rec(
            "4a. Public catalogs scoped strictly per hospital",
            st_ca == 200 and st_cc == 200 and len(a_ids) >= 9 and len(cc_ids) >= 9 and a_ids.isdisjoint(cc_ids),
            f"aarogya={len(a_ids)} citycare={len(cc_ids)} disjoint={a_ids.isdisjoint(cc_ids)}",
        )
        lab_item_a = next((c for c in cat_a if c["department"] == "LAB"), cat_a[0])
        rad_item_a = next((c for c in cat_a if c["department"] == "RADIOLOGY"), cat_a[-1])
        item_cc = cat_cc[0]

        guest_phone_1 = "9800001001"
        guest_name_1 = "Guest Visitor One"

        # 1. Booking without valid OTP fails (401)
        st_no_otp, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": guest_name_1,
                "phone": guest_phone_1,
                "otp": "000000",
                "catalogId": lab_item_a["id"],
                "bookingDate": tomorrow_ist,
            },
        )
        rec("1. Booking without a valid OTP fails (401)", st_no_otp == 401, f"HTTP {st_no_otp}")

        # Request real guest OTP for guest_phone_1
        st_otp1, raw_otp1, otp1 = request_guest_otp(AAROGYA_SLUG, guest_name_1, guest_phone_1)
        rec(
            "2a. Guest OTP sends generic message and hides OTP",
            st_otp1 == 200 and "If the details match, an OTP has been sent" in raw_otp1 and (otp1 is not None and otp1 not in raw_otp1),
            f"HTTP {st_otp1}",
        )

        # 5b. Immediate resend within 60s blocked even with spoofed X-Forwarded-For header
        st_cd, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/otp",
            {"name": guest_name_1, "phone": guest_phone_1},
            headers_extra={"X-Forwarded-For": "203.0.113.250"},
        )
        rec("5b. Resend cooldown blocked (429) even with fake X-Forwarded-For", st_cd == 429, f"HTTP {st_cd}")

        # 4b. Other hospital's catalogId rejected on Aarogya slug
        st_cross_cat, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": guest_name_1,
                "phone": guest_phone_1,
                "otp": otp1 or "123456",
                "catalogId": item_cc["id"],
                "bookingDate": tomorrow_ist,
            },
        )
        rec("4b. Other hospital catalogId rejected (404)", st_cross_cat == 404, f"HTTP {st_cross_cat}")

        # 5c. Past date and date > 30 days ahead rejected
        st_past, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": guest_name_1,
                "phone": guest_phone_1,
                "otp": otp1 or "123456",
                "catalogId": lab_item_a["id"],
                "bookingDate": past_ist,
            },
        )
        st_far, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": guest_name_1,
                "phone": guest_phone_1,
                "otp": otp1 or "123456",
                "catalogId": lab_item_a["id"],
                "bookingDate": far_ist,
            },
        )
        rec("5c. Past date & >30 days ahead rejected (400)", st_past == 400 and st_far == 400, f"past={st_past} far={st_far}")

        # 2b. Valid OTP creates guest booking with token & reference
        st_bk1, raw_bk1 = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": guest_name_1,
                "phone": guest_phone_1,
                "otp": otp1,
                "catalogId": lab_item_a["id"],
                "bookingDate": tomorrow_ist,
                "uhid": "NEW2026000001",  # valid UHID in hospital but WRONG phone -> must silently create guest booking!
            },
        )
        bk1 = json.loads(raw_bk1) if st_bk1 == 201 else {}
        bk1_id = bk1.get("id")
        bk1_ref = bk1.get("bookingReference")
        bk1_tok = bk1.get("tokenNumber")
        if bk1_id:
            created_aarogya_ids.append(bk1_id)
        rec(
            "2b. Valid OTP guest booking gets token & ref (mismatched UHID silent fallback)",
            st_bk1 == 201 and bool(bk1_ref) and bool(bk1_tok) and bk1.get("linkedToPatient") is False,
            f"HTTP {st_bk1} id={bk1_id} ref={bk1_ref} tok={bk1_tok} linked={bk1.get('linkedToPatient')}",
        )

        # 3. Track with right phone works (zero PII), wrong phone & unknown ref return identical 404
        qs_ok = urllib.parse.urlencode({"ref": bk1_ref or "", "phone": guest_phone_1})
        st_tr_ok, raw_tr_ok = http_req("GET", f"/public/h/{AAROGYA_SLUG}/tests/guest/track?{qs_ok}")
        tr_ok = json.loads(raw_tr_ok) if st_tr_ok == 200 else {}
        no_pii = all(k not in tr_ok for k in ("guestName", "guestPhone", "patientName", "patientUhid", "patientId"))

        qs_tok_ok = urllib.parse.urlencode({"token": bk1_tok or 0, "phone": guest_phone_1})
        st_tr_tok, raw_tr_tok = http_req("GET", f"/public/h/{AAROGYA_SLUG}/tests/guest/track?{qs_tok_ok}")
        tr_tok = json.loads(raw_tr_tok) if st_tr_tok == 200 else {}

        qs_wrong_phone = urllib.parse.urlencode({"ref": bk1_ref or "", "phone": "9999999999"})
        st_tr_wp, raw_tr_wp = http_req("GET", f"/public/h/{AAROGYA_SLUG}/tests/guest/track?{qs_wrong_phone}")

        qs_unknown_ref = urllib.parse.urlencode({"ref": "TB-NOPE99", "phone": guest_phone_1})
        st_tr_ur, raw_tr_ur = http_req("GET", f"/public/h/{AAROGYA_SLUG}/tests/guest/track?{qs_unknown_ref}")

        wp_detail = (json.loads(raw_tr_wp) if raw_tr_wp.startswith("{") else {}).get("detail")
        ur_detail = (json.loads(raw_tr_ur) if raw_tr_ur.startswith("{") else {}).get("detail")
        rec(
            "3. Track works with ref or token + right phone; wrong phone matches unknown ref (404, no PII)",
            st_tr_ok == 200 and st_tr_tok == 200 and no_pii
            and tr_ok.get("tokenNumber") == bk1_tok and tr_tok.get("bookingReference") == bk1_ref
            and st_tr_wp == 404 and st_tr_ur == 404 and wp_detail == ur_detail,
            f"ref={st_tr_ok} tok={st_tr_tok} no_pii={no_pii} wrong_phone={st_tr_wp}({wp_detail}) unknown_ref={st_tr_ur}({ur_detail})",
        )

        # 6. Appears in Aarogya staff Direct bookings with guest flag, NOT in CityCare
        st_la, raw_la = http_req("GET", f"/test-bookings?source=DIRECT&date={tomorrow_ist}", token=rec_a)
        st_lcc, raw_lcc = http_req("GET", f"/test-bookings?source=DIRECT&date={tomorrow_ist}", token=admin_cc)
        list_a = json.loads(raw_la) if st_la == 200 else []
        list_cc = json.loads(raw_lcc) if st_lcc == 200 else []
        row_in_a = next((b for b in list_a if b.get("id") == bk1_id), None)
        row_in_cc = next((b for b in list_cc if b.get("id") == bk1_id), None)
        rec(
            "6. Booking appears in Aarogya Direct tab with guest badge & NOT CityCare",
            row_in_a is not None and row_in_a.get("isGuest") is True and row_in_a.get("guestPhone") == guest_phone_1 and row_in_cc is None,
            f"in_A={row_in_a is not None} isGuest={row_in_a.get('isGuest') if row_in_a else None} in_CC={row_in_cc is not None}",
        )

        # 7. Check-in blocked until linked to registered patient, succeeds after linking
        st_ci_block, _ = http_req("POST", f"/test-bookings/{bk1_id}/check-in", {}, token=rec_a)
        st_link, raw_link = http_req(
            "POST",
            f"/test-bookings/{bk1_id}/link-patient",
            {"uhid": "NEW2026000001"},
            token=rec_a,
        )
        linked_dto = json.loads(raw_link) if st_link == 200 else {}
        st_ci_ok, raw_ci_ok = http_req("POST", f"/test-bookings/{bk1_id}/check-in", {}, token=rec_a)
        ci_dto = json.loads(raw_ci_ok) if st_ci_ok == 200 else {}
        rec(
            "7. Check-in blocked for guest (409), succeeds after link-patient & creates labOrder",
            st_ci_block == 409 and st_link == 200 and linked_dto.get("isGuest") is False
            and st_ci_ok == 200 and bool(ci_dto.get("labOrderId")),
            f"blocked={st_ci_block} link={st_link} checkIn={st_ci_ok} labOrderId={ci_dto.get('labOrderId')}",
        )

        # 2c. UHID + matching phone on public booking auto-links to patient (not guest)
        match_phone = "+910000011017"
        _, _, match_otp = request_guest_otp(AAROGYA_SLUG, "Matched Patient", match_phone)
        st_match_bk, raw_match_bk = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": "Matched Patient",
                "phone": match_phone,
                "otp": match_otp,
                "catalogId": lab_item_a["id"],
                "bookingDate": tomorrow_ist,
                "uhid": "NEW2026000001",
            },
        )
        match_bk = json.loads(raw_match_bk) if st_match_bk == 201 else {}
        if match_bk.get("id"):
            created_aarogya_ids.append(match_bk["id"])
        rec(
            "2c. UHID with matching phone auto-links to patient instead of guest",
            st_match_bk == 201 and match_bk.get("linkedToPatient") is True,
            f"HTTP {st_match_bk} linked={match_bk.get('linkedToPatient')}",
        )

        # 5a. OTP 3 wrong attempts lock (423 Locked, even real OTP rejected afterwards)
        lock_phone = "9800001002"
        st_lo, _, real_otp_lock = request_guest_otp(AAROGYA_SLUG, "Lock Tester", lock_phone)
        wrong_code = "000000" if real_otp_lock != "000000" else "999999"
        w_codes = []
        for _ in range(3):
            st_w, _ = http_req(
                "POST",
                f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
                {
                    "name": "Lock Tester",
                    "phone": lock_phone,
                    "otp": wrong_code,
                    "catalogId": lab_item_a["id"],
                    "bookingDate": tomorrow_ist,
                },
            )
            w_codes.append(st_w)
        st_after_lock, raw_after_lock = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": "Lock Tester",
                "phone": lock_phone,
                "otp": real_otp_lock or "123456",
                "catalogId": lab_item_a["id"],
                "bookingDate": tomorrow_ist,
            },
        )
        if st_after_lock == 201:
            al_id = json.loads(raw_after_lock).get("id")
            if al_id:
                created_aarogya_ids.append(al_id)
        rec(
            "5a. Three wrong guest OTPs lock (423, even real OTP blocked afterwards)",
            st_lo == 200 and w_codes[-1] == 423 and st_after_lock == 423,
            f"wrong={w_codes} real_after={st_after_lock}",
        )

        # 5d. Limit 3 active future bookings per phone (note bk1 is now CHECKED_IN for NEW2026000001, not guest_phone_1!)
        limit_phone = "9800001003"
        limit_name = "CapThree Guest"
        lim_success = 0
        for idx in range(3):
            if idx > 0:
                print("[WAIT] Waiting 61s between OTP requests for 3-booking cap test...", flush=True)
                time.sleep(61)
            _, _, l_otp = request_guest_otp(AAROGYA_SLUG, limit_name, limit_phone)
            st_l, raw_l = http_req(
                "POST",
                f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
                {
                    "name": limit_name,
                    "phone": limit_phone,
                    "otp": l_otp,
                    "catalogId": lab_item_a["id"],
                    "bookingDate": day2_ist,
                },
            )
            if st_l == 201:
                lim_success += 1
                bid = json.loads(raw_l).get("id")
                if bid:
                    created_aarogya_ids.append(bid)
        print("[WAIT] Waiting 61s before testing 4th booking over 3-active limit...", flush=True)
        time.sleep(61)
        _, _, otp_4th = request_guest_otp(AAROGYA_SLUG, limit_name, limit_phone)
        st_4th, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": limit_name,
                "phone": limit_phone,
                "otp": otp_4th,
                "catalogId": lab_item_a["id"],
                "bookingDate": day2_ist,
            },
        )
        rec(
            "5d. 3 active future bookings per phone limit enforced (4th -> 409)",
            lim_success == 3 and st_4th == 409,
            f"booked={lim_success} 4th={st_4th}",
        )

        # 5e. Daily department capacity limit (50 on RADIOLOGY for cap_date_ist)
        for _ in range(50):
            st_fill, raw_fill = http_req(
                "POST",
                "/test-bookings",
                {"uhid": "SLK2026000009", "catalogId": rad_item_a["id"], "bookingDate": cap_date_ist},
                token=rec_a,
            )
            if st_fill == 201:
                fid = json.loads(raw_fill).get("id")
                if fid:
                    created_aarogya_ids.append(fid)
            else:
                break

        cap_phone = "9800001004"
        _, _, cap_otp = request_guest_otp(AAROGYA_SLUG, "Over Cap Guest", cap_phone)
        st_over_cap, _ = http_req(
            "POST",
            f"/public/h/{AAROGYA_SLUG}/tests/guest/book",
            {
                "name": "Over Cap Guest",
                "phone": cap_phone,
                "otp": cap_otp,
                "catalogId": rad_item_a["id"],
                "bookingDate": cap_date_ist,
            },
        )
        rec("5e. Guest booking rejected when daily dept capacity (50) is full (409)", st_over_cap == 409, f"HTTP {st_over_cap}")

        # 8. Cleanup all test bookings before reporting
    finally:
        cleanup_fail = 0
        rec_a_clean = login_staff("reception_aarogya", STAFF_PASS_A, 30002)
        for bid in created_aarogya_ids:
            if not bid or not rec_a_clean:
                continue
            st_c, _ = http_req("POST", f"/test-bookings/{bid}/cancel", {}, token=rec_a_clean)
            if st_c not in (200, 409):
                cleanup_fail += 1
        rec(
            "8. Cleanup of all created test bookings",
            cleanup_fail == 0,
            f"cleaned={len(created_aarogya_ids)} cleanup_failures={cleanup_fail}",
        )

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} passed, {total - passed} failed")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
