#!/usr/bin/env python3
"""End-to-end verification for Insurance & Ayushman Card Module (MVP).

Usage:
  API_BASE_URL=http://127.0.0.1:8080 SERVER_LOG_PATH=path/to/server.log \
    DEMO_STAFF_PASSWORD=... SEED_DEMO_PASSWORD=... MYSQL_PASSWORD=... \
    python scripts/verify_insurance.py
"""

import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = (os.environ.get("API_BASE_URL") or os.environ.get("API_BASE") or "http://127.0.0.1:8080").rstrip("/")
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

STAFF_PASS_A = os.environ.get("DEMO_STAFF_PASSWORD") or "Demo@2026!"
STAFF_PASS_CC = os.environ.get("CITYCARE_ADMIN_PASSWORD") or os.environ.get("SEED_DEMO_PASSWORD") or STAFF_PASS_A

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


def login_staff(username, password, tenant_id):
    st, raw = http_req("POST", "/auth/login", {"username": username, "password": password, "tenantId": tenant_id})
    if st != 200:
        return None
    return json.loads(raw).get("accessToken")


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
    pat = re.compile(rf"PATIENT_OTP_DELIVERY\b.*\bslug={re.escape(slug)}\b.*\buhid={re.escape(uhid)}\b.*\botp=(\d{{6}})\b")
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
    st, _ = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    if st == 429:
        print(f"[WAIT] OTP cooldown for {uhid} on {slug}; waiting 61s...", flush=True)
        time.sleep(61)
        off = read_log_offset()
        st, _ = http_req("POST", f"/public/h/{slug}/patient/otp/request", {"uhid": uhid, "phone": phone})
    if st != 200:
        return None
    otp = extract_otp(uhid, slug, off)
    if not otp:
        return None
    st2, raw2 = http_req("POST", f"/public/h/{slug}/patient/otp/verify", {"uhid": uhid, "phone": phone, "otp": otp})
    if st2 != 200:
        return None
    return json.loads(raw2).get("accessToken")


def cleanup_db(created_cov_ids, created_claim_ids, created_invoice_ids, created_charge_ids, created_payment_ids):
    pw = os.environ.get("MYSQL_PASSWORD", "")
    if not pw:
        return False, "MYSQL_PASSWORD unset"
    import pymysql
    use_ssl = os.environ.get("MYSQL_SSL", "").strip().lower() in {"1", "true", "yes", "required"}
    kwargs = {
        "host": os.environ.get("MYSQL_HOST", "127.0.0.1"),
        "port": int(os.environ.get("MYSQL_PORT", "3306")),
        "user": os.environ.get("MYSQL_USER", "root"),
        "password": pw,
        "database": os.environ.get("MYSQL_DATABASE", "zaqsa_hospital"),
        "autocommit": True,
    }
    if use_ssl:
        ctx = ssl.create_default_context()
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        kwargs["ssl"] = ctx
    conn = pymysql.connect(**kwargs)
    try:
        with conn.cursor() as cur:
            for cid in created_cov_ids:
                cur.execute("DELETE FROM coverage_access_log WHERE coverage_id = %s", (cid,))
            for clid in created_claim_ids:
                cur.execute("DELETE FROM insurance_claims WHERE id = UNHEX(REPLACE(%s, '-', ''))", (clid,))
            for pid in created_payment_ids:
                cur.execute("DELETE FROM payments WHERE id = UNHEX(REPLACE(%s, '-', ''))", (pid,))
            for iid in created_invoice_ids:
                cur.execute("DELETE FROM payments WHERE invoice_id = UNHEX(REPLACE(%s, '-', ''))", (iid,))
                cur.execute("DELETE FROM encounter_charges WHERE invoice_id = UNHEX(REPLACE(%s, '-', ''))", (iid,))
                cur.execute("DELETE FROM invoices WHERE id = UNHEX(REPLACE(%s, '-', ''))", (iid,))
            for chid in created_charge_ids:
                cur.execute("DELETE FROM encounter_charges WHERE id = UNHEX(REPLACE(%s, '-', ''))", (chid,))
            for cid in created_cov_ids:
                cur.execute("DELETE FROM patient_coverages WHERE id = %s", (cid,))
        return True, "deleted all created rows"
    finally:
        conn.close()


def main():
    created_cov_ids = []
    created_claim_ids = []
    created_invoice_ids = []
    created_charge_ids = []
    created_payment_ids = []

    try:
        admin_a = login_staff("admin_aarogya", STAFF_PASS_A, 30002)
        rec_a = login_staff("reception_aarogya", STAFF_PASS_A, 30002)
        doc_a = login_staff("dr_ananya_mukherjee", STAFF_PASS_A, 30002)
        pharm_a = login_staff("pharmacy_aarogya", STAFF_PASS_A, 30002)
        admin_cc = login_staff("admin_citycare", STAFF_PASS_CC, 30003)

        rec("Setup: Staff logins", bool(admin_a and rec_a and doc_a and pharm_a and admin_cc),
            f"adminA={bool(admin_a)} recA={bool(rec_a)} docA={bool(doc_a)} pharmA={bool(pharm_a)} adminCC={bool(admin_cc)}")
        if not (admin_a and rec_a and doc_a and pharm_a and admin_cc):
            sys.exit(1)

        pat_tok_a = login_patient(AAROGYA_SLUG, PATIENT_A_UHID, PATIENT_A_PHONE)
        pat_tok_cc = login_patient(CITYCARE_SLUG, CITYCARE_PATIENT_UHID, CITYCARE_PATIENT_PHONE)
        rec("Setup: Patient portal logins", bool(pat_tok_a and pat_tok_cc), f"patA={bool(pat_tok_a)} patCC={bool(pat_tok_cc)}")

        # Resolve patient A & B UUIDs
        st_pa, raw_pa = http_req("GET", f"/patients/search?q={PATIENT_A_UHID}&page=0&size=5", token=admin_a)
        pat_a_id = json.loads(raw_pa)["content"][0]["id"]
        st_pb, raw_pb = http_req("GET", f"/patients/search?q={PATIENT_B_UHID}&page=0&size=5", token=admin_a)
        pat_b_id = json.loads(raw_pb)["content"][0]["id"]
        st_pcc, raw_pcc = http_req("GET", f"/patients/search?q={CITYCARE_PATIENT_UHID}&page=0&size=5", token=admin_cc)
        pat_cc_id = json.loads(raw_pcc)["content"][0]["id"]

        # 7. Aadhaar-looking numbers rejected (with & without hyphens)
        st_aad1, raw_aad1 = http_req(
            "POST",
            f"/insurance/patients/{pat_a_id}/coverages",
            {
                "coverageType": "AYUSHMAN_BHARAT",
                "providerName": "PM-JAY",
                "cardOrPolicyNumber": "123456789012",
                "policyHolderName": "Test Patient",
            },
            token=rec_a,
        )
        st_aad2, _ = http_req(
            "POST",
            f"/insurance/patients/{pat_a_id}/coverages",
            {
                "coverageType": "AYUSHMAN_BHARAT",
                "providerName": "PM-JAY",
                "cardOrPolicyNumber": "1234-5678-9012",
                "policyHolderName": "Test Patient",
            },
            token=rec_a,
        )
        rec("7. Aadhaar-like 12-digit numbers rejected (400)", st_aad1 == 400 and st_aad2 == 400 and "Aadhaar" in raw_aad1,
            f"plain={st_aad1} hyphenated={st_aad2}")

        # 1. Staff adds a coverage and list shows masked number
        full_num = "PMJAY-TST-9988"
        st_add, raw_add = http_req(
            "POST",
            f"/insurance/patients/{pat_a_id}/coverages",
            {
                "coverageType": "AYUSHMAN_BHARAT",
                "providerName": "Ayushman Test Verify",
                "cardOrPolicyNumber": full_num,
                "policyHolderName": "Patient A",
                "relationshipToPatient": "SELF",
                "validFrom": "2026-01-01",
                "validTo": "2027-12-31",
                "sumInsured": 500000,
            },
            token=rec_a,
        )
        cov_id = json.loads(raw_add).get("id") if st_add == 201 else None
        if cov_id:
            created_cov_ids.append(cov_id)
        st_list, raw_list = http_req("GET", f"/insurance/patients/{pat_a_id}/coverages", token=rec_a)
        rec(
            "1. Staff adds coverage & list masks policy number",
            st_add == 201 and st_list == 200 and full_num not in raw_list and "****9988" in raw_list,
            f"covId={cov_id} masked_present={'****9988' in raw_list}",
        )

        # Verify manually (requires note)
        st_vfail, _ = http_req("POST", f"/insurance/coverages/{cov_id}/verify", {"status": "VERIFIED_MANUALLY", "verificationNote": ""}, token=rec_a)
        st_vok, raw_vok = http_req(
            "POST",
            f"/insurance/coverages/{cov_id}/verify",
            {"status": "VERIFIED_MANUALLY", "verificationNote": "Verified on official portal"},
            token=rec_a,
        )
        rec("1b. Coverage manual verify requires note & updates status", st_vfail == 400 and st_vok == 200 and "VERIFIED_MANUALLY" in raw_vok,
            f"emptyNote={st_vfail} verified={st_vok}")

        # 2. Reveal returns full number and writes access log row
        st_rev, raw_rev = http_req("POST", f"/insurance/coverages/{cov_id}/reveal", {}, token=rec_a)
        st_logs, raw_logs = http_req("GET", f"/insurance/coverages/{cov_id}/logs", token=rec_a)
        rec(
            "2. Reveal returns full number & logs VIEW_FULL_NUMBER",
            st_rev == 200 and full_num in raw_rev and st_logs == 200 and "VIEW_FULL_NUMBER" in raw_logs,
            f"reveal={st_rev} logs={st_logs}",
        )

        # Create an expired coverage & confirm claim creation on expired fails
        st_exp, raw_exp = http_req(
            "POST",
            f"/insurance/patients/{pat_a_id}/coverages",
            {
                "coverageType": "PRIVATE_INSURANCE",
                "providerName": "Expired Temp Insurer",
                "cardOrPolicyNumber": "EXP-TST-7766",
                "policyHolderName": "Patient A",
                "validFrom": "2024-01-01",
                "validTo": "2025-01-01",
            },
            token=rec_a,
        )
        exp_cov_id = json.loads(raw_exp).get("id") if st_exp == 201 else None
        if exp_cov_id:
            created_cov_ids.append(exp_cov_id)

        st_exp_clm, _ = http_req(
            "POST",
            "/insurance/claims",
            {"patientId": pat_a_id, "coverageId": exp_cov_id, "requestedAmount": 1000},
            token=rec_a,
        )
        rec("3a. Claim on expired coverage rejected (400)", st_exp_clm == 400, f"HTTP {st_exp_clm}")

        # Create real encounter charge + invoice for Patient A so settlement + invoice split + normal payment can be verified!
        st_enc, raw_enc = http_req("GET", f"/emr/encounters/patient/{pat_a_id}", token=doc_a)
        encs = json.loads(raw_enc) if st_enc == 200 else []
        if not encs:
            rec("Setup: Need encounter for Patient A", False, f"HTTP {st_enc}")
            sys.exit(1)
        enc_id = encs[0]["id"]
        branch_uuid = "00000000-0000-0000-0000-000000000001"
        actor_uuid = "00000000-0000-0000-0000-000000000001"
        st_chg, raw_chg = http_req(
            "POST",
            "/billing/charges",
            {
                "branchId": branch_uuid,
                "encounterId": enc_id,
                "patientId": pat_a_id,
                "serviceCode": "CONS-OPD",
                "category": "CONSULTATION",
                "quantity": 10,
                "payerType": "INSURANCE",
                "postedBy": actor_uuid,
            },
            token=admin_a,
        )
        chg_data = json.loads(raw_chg) if st_chg == 201 else {}
        if chg_data.get("id"):
            created_charge_ids.append(chg_data["id"])

        st_inv, raw_inv = http_req(
            "POST",
            "/billing/invoices",
            {
                "branchId": branch_uuid,
                "encounterId": enc_id,
                "patientId": pat_a_id,
                "invoiceType": "OPD",
                "payerType": "INSURANCE",
                "chargeIds": [chg_data["id"]] if chg_data.get("id") else [],
                "createdBy": actor_uuid,
            },
            token=admin_a,
        )
        inv_data = json.loads(raw_inv) if st_inv == 201 else {}
        inv_id = inv_data.get("id")
        inv_net = float(inv_data.get("netAmount") or 0)
        if inv_id:
            created_invoice_ids.append(inv_id)
        rec("Setup: Created test invoice for split & settlement check", st_inv == 201 and inv_net >= 100, f"chg={st_chg} inv={st_inv} net={inv_net}")
        if not inv_id:
            sys.exit(1)

        # Negative amount check
        st_neg, _ = http_req(
            "POST",
            "/insurance/claims",
            {"patientId": pat_a_id, "coverageId": cov_id, "invoiceId": inv_id, "requestedAmount": -50},
            token=rec_a,
        )

        # 3. Valid transitions & invalid transition rejection
        req_amt = round(inv_net, 2)
        appr_amt = round(inv_net * 0.6, 2)
        st_c1, raw_c1 = http_req(
            "POST",
            "/insurance/claims",
            {"patientId": pat_a_id, "coverageId": cov_id, "invoiceId": inv_id, "requestedAmount": req_amt, "submitPreauth": False},
            token=rec_a,
        )
        clm_id = json.loads(raw_c1).get("id") if st_c1 == 201 else None
        if clm_id:
            created_claim_ids.append(clm_id)

        # Invalid: jump DRAFT -> SETTLED
        st_bad_skip, _ = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/settle",
            {"settledAmount": appr_amt, "idempotencyKey": f"bad-{clm_id}"},
            token=admin_a,
        )

        # Reception advances DRAFT -> PREAUTH_SUBMITTED -> PREAUTH_APPROVED -> CLAIM_SUBMITTED
        st_t1, _ = http_req("POST", f"/insurance/claims/{clm_id}/transition", {"status": "PREAUTH_SUBMITTED"}, token=rec_a)
        st_t2, _ = http_req("POST", f"/insurance/claims/{clm_id}/transition", {"status": "PREAUTH_APPROVED", "approvedAmount": appr_amt}, token=rec_a)
        st_t3, _ = http_req("POST", f"/insurance/claims/{clm_id}/transition", {"status": "CLAIM_SUBMITTED"}, token=rec_a)

        # Reception must NOT settle or reject (403)
        st_rec_settle, _ = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/settle",
            {"settledAmount": appr_amt, "idempotencyKey": f"rec-{clm_id}"},
            token=rec_a,
        )
        st_rec_reject, _ = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/reject",
            {"rejectionReason": "Should not be allowed"},
            token=rec_a,
        )

        # Over-settlement > approvedAmount rejected
        st_over, _ = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/settle",
            {"settledAmount": round(appr_amt + 10.0, 2), "idempotencyKey": f"over-{clm_id}"},
            token=admin_a,
        )
        rec(
            "3b. Claim workflow transitions, negative/skip/over-settlement rejections",
            st_neg == 400 and st_c1 == 201 and st_bad_skip == 400 and st_t1 == 200 and st_t2 == 200 and st_t3 == 200 and st_over == 400,
            f"neg={st_neg} skip={st_bad_skip} t1={st_t1} t2={st_t2} t3={st_t3} over={st_over}",
        )

        # 4. Settlement posts INSURANCE_SETTLEMENT payment + idempotent double-click retry + normal payment still works
        idemp_key = f"ins-stl-{uuid.uuid4().hex[:12]}"
        st_stl, raw_stl = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/settle",
            {"settledAmount": appr_amt, "referenceNumber": "TPA-STL-001", "idempotencyKey": idemp_key},
            token=admin_a,
        )
        stl_json = json.loads(raw_stl) if st_stl == 200 else {}
        if stl_json.get("settledPaymentId"):
            created_payment_ids.append(stl_json["settledPaymentId"])

        # Double-click retry with SAME idempotencyKey returns 200 without duplicating payment
        st_stl_retry, raw_stl_retry = http_req(
            "POST",
            f"/insurance/claims/{clm_id}/settle",
            {"settledAmount": appr_amt, "referenceNumber": "TPA-STL-001", "idempotencyKey": idemp_key},
            token=admin_a,
        )
        retry_pay_id = json.loads(raw_stl_retry).get("settledPaymentId") if st_stl_retry == 200 else None

        # Invoice split + normal cash payment for remaining patient portion
        st_split, raw_split = http_req("GET", f"/insurance/invoices/{inv_id}/split", token=admin_a)
        split = json.loads(raw_split) if st_split == 200 else {}
        rem_bal = float(split.get("balanceDue") or 0)
        st_norm_pay, raw_norm_pay = http_req(
            "POST",
            "/billing/payments",
            {
                "branchId": branch_uuid,
                "invoiceId": inv_id,
                "idempotencyKey": f"cash-{uuid.uuid4().hex[:12]}",
                "amount": rem_bal,
                "paymentMethod": "CASH",
                "receivedBy": "00000000-0000-0000-0000-000000000001",
            },
            token=admin_a,
        )
        if st_norm_pay == 201:
            created_payment_ids.append(json.loads(raw_norm_pay)["id"])
        st_split2, raw_split2 = http_req("GET", f"/insurance/invoices/{inv_id}/split", token=admin_a)
        split2 = json.loads(raw_split2) if st_split2 == 200 else {}

        rec(
            "4. Atomic settlement, idempotent retry, invoice split & normal payment",
            st_stl == 200 and st_stl_retry == 200 and retry_pay_id == stl_json.get("settledPaymentId")
            and abs(float(split.get("insurancePortion", -1)) - appr_amt) < 0.01
            and st_norm_pay == 201 and float(split2.get("balanceDue", -1)) == 0.0,
            f"stl={st_stl} retry={st_stl_retry} ins={split.get('insurancePortion')} normalPay={st_norm_pay} finalBal={split2.get('balanceDue')}",
        )

        # 4b. Legacy /billing/claims sees SETTLED and REJECTED accurately
        st_leg_get, raw_leg_get = http_req("GET", f"/billing/claims/{clm_id}", token=admin_a)
        st_leg_list_stl, raw_leg_list_stl = http_req("GET", "/billing/claims?status=SETTLED", token=admin_a)
        in_settled_list = any(c.get("id") == clm_id and c.get("status") == "SETTLED" for c in (json.loads(raw_leg_list_stl) if st_leg_list_stl == 200 else []))

        st_cr, raw_cr = http_req(
            "POST",
            "/insurance/claims",
            {"patientId": pat_a_id, "coverageId": cov_id, "requestedAmount": 500, "submitPreauth": True},
            token=rec_a,
        )
        rej_id = json.loads(raw_cr).get("id") if st_cr == 201 else None
        if rej_id:
            created_claim_ids.append(rej_id)
        http_req("POST", f"/insurance/claims/{rej_id}/transition", {"status": "PREAUTH_APPROVED", "approvedAmount": 500}, token=rec_a)
        http_req("POST", f"/insurance/claims/{rej_id}/transition", {"status": "CLAIM_SUBMITTED"}, token=rec_a)
        st_rej_do, _ = http_req("POST", f"/insurance/claims/{rej_id}/reject", {"rejectionReason": "Legacy status sync check"}, token=admin_a)
        st_leg_rej, raw_leg_rej = http_req("GET", f"/billing/claims/{rej_id}", token=admin_a)
        st_leg_list_rej, raw_leg_list_rej = http_req("GET", "/billing/claims?status=REJECTED", token=admin_a)
        in_rejected_list = any(c.get("id") == rej_id and c.get("status") == "REJECTED" for c in (json.loads(raw_leg_list_rej) if st_leg_list_rej == 200 else []))
        st_leg_reconcile_403, _ = http_req(
            "PUT",
            f"/billing/claims/{rej_id}/reconcile?approvedAmount=100",
            token=pharm_a,
        )
        st_leg_reconcile_409, raw_leg_reconcile_409 = http_req(
            "PUT",
            f"/billing/claims/{rej_id}/reconcile?approvedAmount=100",
            token=admin_a,
        )
        rec(
            "4b. Legacy /billing/claims shows SETTLED & REJECTED, restricts reconcile to ADMIN (403 non-admin, 409 coverage-backed)",
            st_leg_get == 200 and json.loads(raw_leg_get).get("status") == "SETTLED" and in_settled_list
            and st_rej_do == 200 and st_leg_rej == 200 and json.loads(raw_leg_rej).get("status") == "REJECTED" and in_rejected_list
            and st_leg_reconcile_403 == 403
            and st_leg_reconcile_409 == 409 and "/insurance/claims" in raw_leg_reconcile_409,
            f"settledGet={st_leg_get} inSettled={in_settled_list} rejDo={st_rej_do} rejGet={st_leg_rej} inRejected={in_rejected_list} pharmReconcile={st_leg_reconcile_403} adminReconcile={st_leg_reconcile_409}",
        )

        # 5. Patient portal: sees own masked coverage, can submit, cannot verify/claims/other patients
        st_pin, raw_pin = http_req("GET", "/patient/insurance", token=pat_tok_a, slug=AAROGYA_SLUG)
        st_psub, raw_psub = http_req(
            "POST",
            "/patient/insurance",
            {
                "coverageType": "OTHER_GOVT_SCHEME",
                "providerName": "Patient Submitted Scheme",
                "cardOrPolicyNumber": "PAT-SUB-4455",
                "policyHolderName": "Patient A",
            },
            token=pat_tok_a,
            slug=AAROGYA_SLUG,
        )
        psub_cov = json.loads(raw_psub) if st_psub == 201 else {}
        if psub_cov.get("id"):
            created_cov_ids.append(psub_cov["id"])
        st_p_verify, _ = http_req("POST", f"/insurance/coverages/{cov_id}/verify", {"verificationNote": "hack"}, token=pat_tok_a)
        st_p_claim, _ = http_req("POST", "/insurance/claims", {"patientId": pat_a_id, "coverageId": cov_id, "requestedAmount": 100}, token=pat_tok_a)
        st_p_other_cov, _ = http_req("GET", f"/insurance/patients/{pat_b_id}/coverages", token=pat_tok_a)
        rec(
            "5. Patient sees masked coverage, can submit (UNVERIFIED), blocked from verify/claims/other patient",
            st_pin == 200 and full_num not in raw_pin and "****9988" in raw_pin
            and st_psub == 201 and psub_cov.get("verificationStatus") == "UNVERIFIED" and psub_cov.get("submittedBy") == "PATIENT"
            and st_p_verify == 403 and st_p_claim == 403 and st_p_other_cov == 403,
            f"get={st_pin} sub={st_psub} verify={st_p_verify} claim={st_p_claim} other={st_p_other_cov}",
        )

        # 6. Cross-hospital isolation (CityCare staff & patient cannot see/use Aarogya coverage or claims)
        st_cc_read_cov, _ = http_req("GET", f"/insurance/coverages/{cov_id}", token=admin_cc)
        st_cc_read_pat, _ = http_req("GET", f"/insurance/patients/{pat_a_id}/coverages", token=admin_cc)
        st_cc_use_cov, _ = http_req(
            "POST",
            "/insurance/claims",
            {"patientId": pat_cc_id, "coverageId": cov_id, "requestedAmount": 500},
            token=admin_cc,
        )
        st_cc_pat_on_a, _ = http_req("GET", "/patient/insurance", token=pat_tok_cc, slug=AAROGYA_SLUG)
        rec(
            "6. Cross-hospital isolation (CityCare staff & patient blocked on Aarogya data)",
            st_cc_read_cov == 404 and st_cc_read_pat == 404 and st_cc_use_cov == 404 and st_cc_pat_on_a == 403,
            f"ccCov={st_cc_read_cov} ccPat={st_cc_read_pat} ccClaimOnA={st_cc_use_cov} ccPatSlugA={st_cc_pat_on_a}",
        )

        # 8. Role checks
        st_doc_read, raw_doc_read = http_req("GET", f"/insurance/patients/{pat_a_id}/coverages", token=doc_a)
        st_doc_write, _ = http_req("POST", f"/insurance/patients/{pat_a_id}/coverages", {"coverageType": "AYUSHMAN_BHARAT", "providerName": "X", "cardOrPolicyNumber": "DOC-111111", "policyHolderName": "X"}, token=doc_a)
        st_doc_rev, _ = http_req("POST", f"/insurance/coverages/{cov_id}/reveal", {}, token=doc_a)
        st_pharm_read, _ = http_req("GET", f"/insurance/patients/{pat_a_id}/coverages", token=pharm_a)
        st_staff_on_pat, _ = http_req("GET", "/patient/insurance", token=admin_a, slug=AAROGYA_SLUG)
        rec(
            "8. Role matrix (DOCTOR read masked 200 & write/reveal 403; PHARMACIST 403; REC settle/reject 403; staff->patient 403)",
            st_doc_read == 200 and full_num not in raw_doc_read and st_doc_write == 403 and st_doc_rev == 403
            and st_pharm_read == 403 and st_rec_settle == 403 and st_rec_reject == 403 and st_staff_on_pat == 403,
            f"docRead={st_doc_read} docWrite={st_doc_write} docRev={st_doc_rev} pharm={st_pharm_read} recSettle={st_rec_settle} recRej={st_rec_reject} staffPat={st_staff_on_pat}",
        )

    finally:
        ok_clean, clean_msg = cleanup_db(
            created_cov_ids, created_claim_ids, created_invoice_ids, created_charge_ids, created_payment_ids
        )
        rec("9. Cleanup of all test coverages, claims, invoice, charge & payments", ok_clean, clean_msg)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} passed, {total - passed} failed")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
