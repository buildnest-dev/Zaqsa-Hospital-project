#!/usr/bin/env python3
"""End-to-end verification suite for Emergency Ambulance Booking, Live Tracking & Driver Console.

Usage:
  API_BASE_URL=http://127.0.0.1:8080 DEMO_STAFF_PASSWORD="<pw>" python scripts/verify_ambulance.py
"""

from concurrent.futures import ThreadPoolExecutor
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = (os.environ.get("API_BASE_URL") or "http://127.0.0.1:8080").rstrip("/")
PASSWORD = os.environ.get("DEMO_STAFF_PASSWORD") or os.environ.get("SEED_DEMO_PASSWORD") or "Demo@2026!"

results = []
created_refs = []


def req(method, path, body=None, token=None, timeout=60):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw.strip().startswith(("{", "[")) else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw.strip().startswith(("{", "[")) else raw
        except Exception:
            parsed = raw
        return e.code, parsed


def rec(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {detail}")


def login(tenant_id, username):
    st, d = req("POST", "/auth/login", {"tenantId": tenant_id, "username": username, "password": PASSWORD})
    if st != 200 or not isinstance(d, dict) or not d.get("accessToken"):
        print(f"FATAL: Login failed for {username}@{tenant_id}: HTTP {st} {d}", file=sys.stderr)
        sys.exit(1)
    return d["accessToken"]


def cleanup_db():
    if not created_refs or not os.environ.get("MYSQL_HOST"):
        return
    try:
        import pymysql
        kwargs = {
            "host": os.environ["MYSQL_HOST"],
            "port": int(os.environ.get("MYSQL_PORT") or "3306"),
            "user": os.environ.get("MYSQL_USER") or "root",
            "password": os.environ.get("MYSQL_PASSWORD") or "",
            "database": os.environ.get("MYSQL_DATABASE") or "zaqsa_hospital",
            "autocommit": True,
        }
        if str(os.environ.get("MYSQL_SSL") or "").lower() == "true":
            ctx = ssl.create_default_context()
            ctx.minimum_version = ssl.TLSVersion.TLSv1_2
            kwargs["ssl"] = ctx
        conn = pymysql.connect(**kwargs)
        with conn.cursor() as cur:
            ph = ",".join(["%s"] * len(created_refs))
            cur.execute(f"DELETE FROM ambulance_trips WHERE booking_reference IN ({ph})", tuple(created_refs))
            cur.execute("UPDATE ambulances SET status = 'AVAILABLE', assigned_driver_id = NULL WHERE tenant_id IN (30002, 30003) AND status = 'ON_TRIP'")
        conn.close()
        print(f"Cleaned up {len(created_refs)} test ambulance trip(s).")
    except Exception as e:
        print(f"Warning: DB cleanup failed: {e}", file=sys.stderr)


def main():
    # 1. Public ambulance options include ICU, AC, NON_AC; unset fare stays null (hidden)
    st, opts = req("GET", "/public/h/aarogya-demo/ambulance/options")
    opt_list = opts.get("options", []) if isinstance(opts, dict) else []
    opt_map = {o.get("category"): o for o in opt_list}
    rec(
        "Public ambulance options & hidden unset fares (isDemo=True)",
        st == 200
        and opts.get("isDemo") is True
        and {"ICU", "AC", "NON_AC"}.issubset(set(opt_map.keys()))
        and opt_map["ICU"].get("baseFare") is not None
        and opt_map["NON_AC"].get("baseFare") is None,
        f"status={st}, isDemo={opts.get('isDemo') if isinstance(opts, dict) else None}, categories={list(opt_map.keys())}, non_ac_fare={opt_map.get('NON_AC', {}).get('baseFare')}",
    )

    st_cc, opts_cc = req("GET", "/public/h/citycare-demo/ambulance/options")
    rec("CityCare isolated options", st_cc == 200 and opts_cc.get("hospitalSlug") == "citycare-demo", f"slug={opts_cc.get('hospitalSlug') if isinstance(opts_cc, dict) else opts_cc}")

    # 2. Booking without GPS leaves coordinates null & hides contactPhone before accept
    caller_phone = "9830011223"
    st_b, booked = req("POST", "/public/h/aarogya-demo/ambulance/book", {
        "category": "ICU",
        "callerName": "Rohan Chatterjee",
        "callerPhone": caller_phone,
        "pickupAddress": "Sector V Salt Lake, Kolkata",
        "emergencyNotes": "Chest pain urgent pickup",
    })
    ref = booked.get("bookingReference") if isinstance(booked, dict) else None
    if ref:
        created_refs.append(ref)
    rec(
        "Public ICU ambulance booking (no fake GPS, contact hidden before accept)",
        st_b == 201
        and bool(ref)
        and booked.get("status") == "REQUESTED"
        and not booked.get("driverAccepted")
        and booked.get("contactPhone") is None
        and booked.get("pickupLat") is None
        and booked.get("currentLat") is None
        and booked.get("etaMinutes") is None,
        f"status={st_b}, ref={ref}, pickupLat={booked.get('pickupLat') if isinstance(booked, dict) else None}",
    )

    # 3. Wrong phone and cross-hospital slug tracking rejected cleanly (404)
    st_wp, _ = req("GET", f"/public/h/aarogya-demo/ambulance/track?ref={urllib.parse.quote(ref)}&phone=9999999999")
    st_xh, _ = req("GET", f"/public/h/citycare-demo/ambulance/track?ref={urllib.parse.quote(ref)}&phone={caller_phone}")
    rec("Tracking blocks wrong phone & wrong hospital slug (404)", st_wp == 404 and st_xh == 404, f"wrong_phone={st_wp}, wrong_slug={st_xh}")

    # 4. Logins + tenant isolation + concurrent driver race
    drv1 = login(30002, "driver_aarogya")
    drv2 = login(30002, "driver2_aarogya")
    drv_cc = login(30003, "driver_citycare")
    rec_aar = login(30002, "reception_aarogya")
    phm_aar = login(30002, "pharmacy_aarogya")

    st_t, trips_aar = req("GET", "/ambulance/driver/trips", token=drv1)
    found = next((t for t in (trips_aar if isinstance(trips_aar, list) else []) if t.get("bookingReference") == ref), None)
    rec("Aarogya driver sees incoming patient request", st_t == 200 and found is not None, f"status={st_t}, trip_id={found.get('id') if found else None}")
    trip_id = found["id"]

    st_ct, trips_cc = req("GET", "/ambulance/driver/trips", token=drv_cc)
    cc_leak = any(t.get("bookingReference") == ref for t in (trips_cc if isinstance(trips_cc, list) else []))
    st_ca, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/accept", {}, token=drv_cc)
    rec("CityCare driver cannot see or accept Aarogya trip", st_ct == 200 and not cc_leak and st_ca in (403, 404), f"leaked={cc_leak}, accept_status={st_ca}")

    # Unassigned trip cannot be updated or moved by a driver before acceptance
    st_un1, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/location", {"lat": 22.575, "lng": 88.375}, token=drv1)
    st_un2, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/status", {"status": "CANCELLED"}, token=drv1)
    rec("Driver cannot update unassigned trip before accepting", st_un1 in (400, 403) and st_un2 == 403, f"loc={st_un1}, status={st_un2}")

    # Concurrent race: two Aarogya drivers accept the exact same trip simultaneously
    def accept_as(tok, phone):
        return req("POST", f"/ambulance/driver/trips/{trip_id}/accept", {"contactPhone": phone}, token=tok)

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(accept_as, drv1, "+91-98300-77101")
        f2 = pool.submit(accept_as, drv2, "+91-98300-77109")
        r1 = f1.result()
        r2 = f2.result()

    statuses = sorted([r1[0], r2[0]])
    winner_tok, winner_phone, loser_tok = (drv1, "+91-98300-77101", drv2) if r1[0] == 200 else (drv2, "+91-98300-77109", drv1)
    rec("Concurrent driver accept race: exactly one succeeds (200 & 409)", statuses == [200, 409], f"statuses={statuses}")

    # Losing driver in the same hospital CANNOT update winner's assigned trip
    st_other_loc, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/location", {"lat": 22.58, "lng": 88.40}, token=loser_tok)
    st_other_st, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/status", {"status": "AT_PICKUP"}, token=loser_tok)
    st_cc_loc, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/location", {"lat": 22.58, "lng": 88.40}, token=drv_cc)
    rec(
        "Other driver (same or foreign hospital) cannot update assigned trip",
        st_other_loc == 403 and st_other_st == 403 and st_cc_loc in (403, 404),
        f"same_hosp_loc={st_other_loc}, same_hosp_status={st_other_st}, foreign_loc={st_cc_loc}",
    )

    # 5. RBAC checks for AMBULANCE_DRIVER & unrelated roles
    st_rb1, _ = req("GET", "/patients/search?q=", token=drv1)
    st_rb2, _ = req("GET", "/billing/ledger", token=drv1)
    st_rb3, _ = req("GET", "/ambulance/driver/trips", token=phm_aar)
    st_rb4, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/accept", {}, token=rec_aar)
    rec("RBAC least-privilege for AMBULANCE_DRIVER & RECEPTIONIST", st_rb1 == 403 and st_rb2 == 403 and st_rb3 == 403 and st_rb4 == 403, f"pat={st_rb1}, bill={st_rb2}, phm={st_rb3}, rec_accept={st_rb4}")

    # 6. Before real GPS arrives, tracker shows driver contactPhone & currentLat is still null
    st_pre, tr_pre = req("GET", f"/public/h/aarogya-demo/ambulance/track?ref={urllib.parse.quote(ref)}&phone={caller_phone}")
    rec(
        "After accept (pre-GPS): contactPhone shown, no fake GPS coordinates",
        st_pre == 200 and tr_pre.get("driverAccepted") is True and tr_pre.get("contactPhone") == winner_phone and tr_pre.get("currentLat") is None and tr_pre.get("etaMinutes") is None,
        f"status={st_pre}, contact={tr_pre.get('contactPhone') if isinstance(tr_pre, dict) else None}, curLat={tr_pre.get('currentLat') if isinstance(tr_pre, dict) else None}",
    )

    # 7. Assigned driver pushes real GPS -> tracker shows real GPS + locationAgeSeconds
    st_loc, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/location", {"lat": 22.5775, "lng": 88.3955}, token=winner_tok)
    st_tr, tr = req("GET", f"/public/h/aarogya-demo/ambulance/track?ref={urllib.parse.quote(ref)}&phone={caller_phone}")
    rec(
        "Assigned driver broadcasts real GPS -> tracker receives coords & age",
        st_loc == 200 and st_tr == 200 and tr.get("currentLat") is not None and abs(float(tr.get("currentLat")) - 22.5775) < 0.001 and tr.get("locationAgeSeconds") is not None,
        f"loc={st_loc}, age={tr.get('locationAgeSeconds') if isinstance(tr, dict) else None}s, eta={tr.get('etaMinutes') if isinstance(tr, dict) else None}",
    )

    # 8. Advance trip through EN_ROUTE -> COMPLETED and verify ambulance returns to AVAILABLE
    st_s1, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/status", {"status": "AT_PICKUP"}, token=winner_tok)
    st_s2, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/status", {"status": "EN_ROUTE"}, token=winner_tok)
    st_s3, _ = req("POST", f"/ambulance/driver/trips/{trip_id}/status", {"status": "COMPLETED"}, token=winner_tok)
    st_fl, fleet = req("GET", "/ambulance/fleet", token=winner_tok)
    all_avail = all(v.get("status") == "AVAILABLE" for v in (fleet if isinstance(fleet, list) else []))
    rec("Trip completion frees vehicle back to AVAILABLE", st_s1 == 200 and st_s2 == 200 and st_s3 == 200 and st_fl == 200 and all_avail, f"s1={st_s1}, s2={st_s2}, s3={st_s3}, all_avail={all_avail}")

    cleanup_db()
    passed = sum(1 for _, ok, _ in results if ok)
    failed = sum(1 for _, ok, _ in results if not ok)
    print(f"\nAMBULANCE SUMMARY: {passed}/{len(results)} passed, {failed} failed")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
