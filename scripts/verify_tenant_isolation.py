#!/usr/bin/env python3
"""Cross-tenant isolation verification for ZAQSA Hospital OS.

Tests bidirectional isolation between Aarogya Demo (tenant 30002) and CityCare Demo (tenant 30003):
- Org & branch APIs (/auth/admin/branches, departments, roles, staff-profiles, queue-settings)
- Admin user & registration APIs (/auth/admin/users, /auth/register)
- Patients by ID (/patients/{id})
- Billing by ID (/billing/invoices/{id}, /billing/payments)
- Reports proxy (/reports/* with tenant_id / branch_id params)
- Pharmacy stock & branch-scoped inventory (/pharmacy/stock*, /inventory/*)
- Header / query / body tenant spoofing checks

Credentials are read from environment variables (never hardcoded secrets):
  API_BASE_URL              (default: http://localhost:8080)
  AAROGYA_ADMIN_USERNAME    (default: admin_aarogya)
  AAROGYA_ADMIN_PASSWORD    (fallback: DEMO_STAFF_PASSWORD)
  CITYCARE_ADMIN_USERNAME   (default: admin_citycare)
  CITYCARE_ADMIN_PASSWORD   (fallback: SEED_DEMO_PASSWORD, DEMO_STAFF_PASSWORD)
"""

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("API_BASE_URL", "http://localhost:8080").rstrip("/")
AAROGYA_TENANT = int(os.environ.get("AAROGYA_TENANT_ID", "30002"))
CITYCARE_TENANT = int(os.environ.get("CITYCARE_TENANT_ID", "30003"))

AAROGYA_USER = os.environ.get("AAROGYA_ADMIN_USERNAME", "admin_aarogya")
AAROGYA_PASS = os.environ.get("AAROGYA_ADMIN_PASSWORD") or os.environ.get("DEMO_STAFF_PASSWORD") or os.environ.get("SEED_DEMO_PASSWORD") or ""
CITYCARE_USER = os.environ.get("CITYCARE_ADMIN_USERNAME", "admin_citycare")
CITYCARE_PASS = os.environ.get("CITYCARE_ADMIN_PASSWORD") or os.environ.get("SEED_DEMO_PASSWORD") or os.environ.get("DEMO_STAFF_PASSWORD") or ""

results = []


def http_req(method, path, body=None, token=None, extra_headers=None, timeout=60):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:
        return 0, str(e).encode("utf-8")


def rec(name, ok, detail=""):
    results.append((name, ok, detail))
    status = "PASS" if ok else "FAIL"
    print(f"[{status}] {name}: {detail}")


def login(username, password, tenant_id, env_token_key=None):
    if env_token_key and os.environ.get(env_token_key):
        return os.environ[env_token_key].strip()
    if not password:
        return None
    st, raw = http_req(
        "POST",
        "/auth/login",
        {"username": username, "password": password, "tenantId": tenant_id},
    )
    if st != 200:
        print(f"Login failed for {username} (tenant {tenant_id}): HTTP {st}")
        return None
    return json.loads(raw.decode("utf-8")).get("accessToken")


def first_id(token, path, key="id"):
    st, raw = http_req("GET", path, token=token)
    if st != 200:
        return None
    try:
        data = json.loads(raw.decode("utf-8"))
        items = data.get("content") if isinstance(data, dict) else data
        if isinstance(items, list) and items:
            return items[0].get(key) or items[0].get("id")
    except Exception:
        pass
    return None


def assert_blocked(label, method, path, token, body=None, extra_headers=None, allowed=(403, 404)):
    st, raw = http_req(method, path, body=body, token=token, extra_headers=extra_headers)
    rec(label, st in allowed, f"HTTP {st} (expected {allowed})")


def discover_resources(token, tenant_id, default_branch_id, default_user_id, default_loc_id):
    branch_id = first_id(token, f"/auth/admin/branches?tenantId={tenant_id}") or default_branch_id
    return {
        "branch_id": branch_id,
        "patient_id": first_id(token, "/patients/search?q=&page=0&size=5") or "00000000-0000-0000-0000-000000000999",
        "invoice_id": first_id(token, "/billing/ledger", key="invoiceId") or "00000000-0000-0000-0000-000000000999",
        "user_id": first_id(token, f"/auth/admin/users?tenantId={tenant_id}&page=0&size=5") or default_user_id,
        "role_id": first_id(token, f"/auth/admin/roles?tenantId={tenant_id}") or 1,
        "dept_id": first_id(token, f"/auth/admin/departments?branchId={branch_id}") or 1,
        "stock_location_id": first_id(token, "/pharmacy/stock/locations") or default_loc_id,
        "stock_item_id": first_id(token, "/pharmacy/stock?page=0&size=5") or 999999,
        "asset_id": first_id(token, f"/inventory/biomedical-assets?branchId={branch_id}") or 999999,
    }


def run_cross_tenant_suite(actor_label, actor_token, actor_tenant, target_tenant, target_branch, target):
    prefix = f"{actor_label} (T{actor_tenant}) -> T{target_tenant}"

    # 1. Org & Branch APIs
    assert_blocked(f"{prefix} GET branches?tenantId", "GET", f"/auth/admin/branches?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET branches/{target_branch}?tenantId", "GET", f"/auth/admin/branches/{target_branch}?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} POST branches body tenantId",
        "POST",
        "/auth/admin/branches",
        actor_token,
        body={"tenantId": target_tenant, "name": "CrossTenantBranch", "code": "XTB99"},
        allowed=(403,),
    )
    assert_blocked(
        f"{prefix} PUT branches/{target_branch}",
        "PUT",
        f"/auth/admin/branches/{target_branch}?tenantId={target_tenant}",
        actor_token,
        body={"tenantId": target_tenant, "name": "CrossTenantEdit", "code": "XTE99"},
        allowed=(403,),
    )
    assert_blocked(f"{prefix} GET departments?branchId", "GET", f"/auth/admin/departments?branchId={target_branch}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} GET departments/{target['dept_id']}?branchId",
        "GET",
        f"/auth/admin/departments/{target['dept_id']}?branchId={target_branch}",
        actor_token,
        allowed=(403,),
    )
    assert_blocked(f"{prefix} GET roles?tenantId", "GET", f"/auth/admin/roles?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} GET roles/{target['role_id']}?tenantId",
        "GET",
        f"/auth/admin/roles/{target['role_id']}?tenantId={target_tenant}",
        actor_token,
        allowed=(403,),
    )
    assert_blocked(f"{prefix} GET staff-profiles?tenantId", "GET", f"/auth/admin/staff-profiles?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET queue-settings?tenantId", "GET", f"/auth/admin/queue-settings?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} PUT queue-settings?tenantId",
        "PUT",
        f"/auth/admin/queue-settings?tenantId={target_tenant}",
        actor_token,
        body={"queueMode": False, "queueOpeningMinutesBefore": 30},
        allowed=(403,),
    )

    # 2. Admin User & Register APIs
    assert_blocked(f"{prefix} GET users?tenantId", "GET", f"/auth/admin/users?tenantId={target_tenant}&page=0&size=5", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET users/{target['user_id']}?tenantId", "GET", f"/auth/admin/users/{target['user_id']}?tenantId={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} POST /auth/admin/users body tenantId",
        "POST",
        "/auth/admin/users",
        actor_token,
        body={
            "tenantId": target_tenant,
            "branchId": target_branch,
            "username": "xtenant_probe_user",
            "password": "ProbePassword!123",
            "fullName": "Cross Tenant Probe",
            "email": "xtenant_probe@example.invalid",
            "roleSlugs": ["RECEPTIONIST"],
        },
        allowed=(403,),
    )
    assert_blocked(
        f"{prefix} POST /auth/register body tenantId",
        "POST",
        "/auth/register",
        actor_token,
        body={
            "tenantId": target_tenant,
            "branchId": target_branch,
            "username": "xtenant_reg_user",
            "password": "ProbePassword!123",
            "fullName": "Cross Tenant Reg",
            "email": "xtenant_reg@example.invalid",
            "roleSlugs": ["RECEPTIONIST"],
        },
        allowed=(403,),
    )
    assert_blocked(
        f"{prefix} PUT users/{target['user_id']}?tenantId",
        "PUT",
        f"/auth/admin/users/{target['user_id']}?tenantId={target_tenant}",
        actor_token,
        body={"fullName": "Unauthorized Update"},
        allowed=(403,),
    )
    assert_blocked(
        f"{prefix} PUT users/{target['user_id']}/roles?tenantId",
        "PUT",
        f"/auth/admin/users/{target['user_id']}/roles?tenantId={target_tenant}",
        actor_token,
        body={"roleSlugs": ["HOSPITAL_ADMIN"]},
        allowed=(403,),
    )
    assert_blocked(f"{prefix} DELETE users/{target['user_id']}?tenantId", "DELETE", f"/auth/admin/users/{target['user_id']}?tenantId={target_tenant}", actor_token, allowed=(403,))

    # 3. Patients (by ID)
    assert_blocked(f"{prefix} GET /patients/{target['patient_id']}", "GET", f"/patients/{target['patient_id']}", actor_token)
    assert_blocked(
        f"{prefix} PUT /patients/{target['patient_id']}",
        "PUT",
        f"/patients/{target['patient_id']}",
        actor_token,
        body={"branchId": str(target_branch), "firstName": "Cross", "lastName": "TenantEdit", "gender": "OTHER"},
    )

    # 4. Billing
    assert_blocked(f"{prefix} GET /billing/invoices/{target['invoice_id']}", "GET", f"/billing/invoices/{target['invoice_id']}", actor_token)
    assert_blocked(
        f"{prefix} POST /billing/payments cross-tenant invoice",
        "POST",
        "/billing/payments",
        actor_token,
        body={
            "branchId": f"00000000-0000-0000-0000-{int(target_branch):012d}",
            "invoiceId": str(target["invoice_id"]),
            "idempotencyKey": f"xtenant-probe-{actor_tenant}-{target_tenant}",
            "amount": 10.00,
            "paymentMethod": "CASH",
            "receivedBy": "00000000-0000-0000-0000-000000000001",
        },
    )

    # 5. Reports
    assert_blocked(f"{prefix} GET /reports/bed-occupancy?tenant_id={target_tenant}", "GET", f"/reports/bed-occupancy?tenant_id={target_tenant}", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET /reports/revenue-summary?branch_id={target_branch}", "GET", f"/reports/revenue-summary?branch_id={target_branch}", actor_token, allowed=(403,))

    # 6. Inventory & Pharmacy Stock
    assert_blocked(f"{prefix} GET /pharmacy/stock?locationId={target['stock_location_id']}", "GET", f"/pharmacy/stock?locationId={target['stock_location_id']}", actor_token, allowed=(403, 404))
    assert_blocked(f"{prefix} GET /pharmacy/stock/movements?locationId={target['stock_location_id']}", "GET", f"/pharmacy/stock/movements?locationId={target['stock_location_id']}", actor_token, allowed=(403, 404))
    assert_blocked(
        f"{prefix} POST /pharmacy/stock/adjust item={target['stock_item_id']}",
        "POST",
        "/pharmacy/stock/adjust",
        actor_token,
        body={"stockItemId": target["stock_item_id"], "quantityDelta": 1, "notes": "Cross-tenant test"},
    )
    assert_blocked(f"{prefix} GET /inventory/biomedical-assets?branchId={target_branch}", "GET", f"/inventory/biomedical-assets?branchId={target_branch}", actor_token, allowed=(403,))
    assert_blocked(
        f"{prefix} POST /inventory/biomedical-assets branchId={target_branch}",
        "POST",
        "/inventory/biomedical-assets",
        actor_token,
        body={"branchId": target_branch, "assetName": "ProbeMonitor", "assetCode": "XT-PROBE-01"},
        allowed=(403,),
    )
    assert_blocked(f"{prefix} GET /inventory/blood-bank/units?branchId={target_branch}", "GET", f"/inventory/blood-bank/units?branchId={target_branch}", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET /inventory/cssd/cycles?branchId={target_branch}", "GET", f"/inventory/cssd/cycles?branchId={target_branch}", actor_token, allowed=(403,))
    assert_blocked(f"{prefix} GET /inventory/housekeeping/tasks?branchId={target_branch}", "GET", f"/inventory/housekeeping/tasks?branchId={target_branch}", actor_token, allowed=(403,))


def check_header_and_query_override(label, token, expected_tenant_id, other_tenant_id, other_patient_id):
    # Spoofed X-Tenant-Id header must be stripped by JwtAuthenticationFilter
    st, raw = http_req(
        "GET",
        "/auth/entitlements",
        token=token,
        extra_headers={"X-Tenant-Id": str(other_tenant_id)},
    )
    ent_ok = False
    if st == 200:
        data = json.loads(raw.decode("utf-8"))
        ent_ok = int(data.get("tenantId", -1)) == expected_tenant_id
    rec(f"{label}: X-Tenant-Id spoof ignored on /auth/entitlements", ent_ok, f"HTTP {st} expected tenantId={expected_tenant_id}")

    # Passing ?tenantId=<other> to JWT-scoped search must not expose other tenant's records
    st_p, raw_p = http_req("GET", f"/patients/search?tenantId={other_tenant_id}&q=&page=0&size=20", token=token)
    no_leak = False
    if st_p == 200:
        pdata = json.loads(raw_p.decode("utf-8"))
        items = pdata.get("content") if isinstance(pdata, dict) else pdata
        ids = {item.get("id") for item in (items or []) if isinstance(item, dict)}
        no_leak = other_patient_id not in ids
    elif st_p in (403, 404):
        no_leak = True
    rec(f"{label}: query ?tenantId={other_tenant_id} cannot leak target patient", no_leak, f"HTTP {st_p}")


def check_default_deny_rbac(token, doc_token=None):
    for method, path in (
        ("GET", "/actuator/env"),
        ("GET", "/v3/api-docs"),
        ("GET", "/unknown/default-deny-probe"),
        ("DELETE", "/emr/diagnoses/1"),
    ):
        st, _ = http_req(method, path, token=token)
        allowed = (403, 404) if path == "/v3/api-docs" else (403,)
        rec(f"Default-deny RBAC blocks hospital admin from {method} {path}", st in allowed, f"HTTP {st}")
    if doc_token:
        for path in ("/metrics", "/swagger-ui/index.html"):
            st, _ = http_req("GET", path, token=doc_token)
            rec(f"RBAC blocks DOCTOR from {path}", st == 403, f"HTTP {st}")


def main():
    aarogya_tok = login(AAROGYA_USER, AAROGYA_PASS, AAROGYA_TENANT, env_token_key="AAROGYA_ADMIN_TOKEN")
    rec(f"Login {AAROGYA_USER} (tenant {AAROGYA_TENANT})", bool(aarogya_tok), "JWT issued" if aarogya_tok else "Failed")

    doc_tok = login("dr_ananya_mukherjee", AAROGYA_PASS, AAROGYA_TENANT) if AAROGYA_PASS else None

    citycare_tok = login(CITYCARE_USER, CITYCARE_PASS, CITYCARE_TENANT, env_token_key="CITYCARE_ADMIN_TOKEN")
    rec(
        f"Login {CITYCARE_USER} (tenant {CITYCARE_TENANT})",
        bool(citycare_tok),
        "JWT issued" if citycare_tok else "Failed (set CITYCARE_ADMIN_PASSWORD or SEED_DEMO_PASSWORD)",
    )

    aarogya_res = (
        discover_resources(aarogya_tok, AAROGYA_TENANT, 30002, 30003, 30002)
        if aarogya_tok
        else {
            "branch_id": 30002,
            "patient_id": "00000000-0000-0000-0000-000000000999",
            "invoice_id": "00000000-0000-0000-0000-000000000999",
            "user_id": 30003,
            "role_id": 1,
            "dept_id": 1,
            "stock_location_id": 30002,
            "stock_item_id": 999999,
            "asset_id": 999999,
        }
    )
    citycare_res = (
        discover_resources(citycare_tok, CITYCARE_TENANT, 30003, 30003, 30003)
        if citycare_tok
        else {
            "branch_id": 30003,
            "patient_id": "00000000-0000-0000-0000-000000000001",
            "invoice_id": "00000000-0000-0000-0000-000000000001",
            "user_id": 1,
            "role_id": 1,
            "dept_id": 1,
            "stock_location_id": 1,
            "stock_item_id": 999999,
            "asset_id": 999999,
        }
    )

    if aarogya_tok:
        run_cross_tenant_suite("Aarogya admin", aarogya_tok, AAROGYA_TENANT, CITYCARE_TENANT, citycare_res["branch_id"], citycare_res)
        check_header_and_query_override("Aarogya admin", aarogya_tok, AAROGYA_TENANT, CITYCARE_TENANT, citycare_res["patient_id"])
        check_default_deny_rbac(aarogya_tok, doc_tok)

    if citycare_tok:
        run_cross_tenant_suite("CityCare admin", citycare_tok, CITYCARE_TENANT, AAROGYA_TENANT, aarogya_res["branch_id"], aarogya_res)
        check_header_and_query_override("CityCare admin", citycare_tok, CITYCARE_TENANT, AAROGYA_TENANT, aarogya_res["patient_id"])

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    failed = total - passed
    print(f"\nSUMMARY: {passed}/{total} passed, {failed} failed")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
