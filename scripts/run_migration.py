#!/usr/bin/env python3
"""Simple, TiDB- and MySQL-8-compatible SQL migration runner.

Usage:
  python scripts/run_migration.py database/migrations/007_test_bookings.sql

Connection environment variables:
  MYSQL_HOST      (default: 127.0.0.1)
  MYSQL_PORT      (default: 3306)
  MYSQL_USER      (default: root)
  MYSQL_PASSWORD  (required; never printed)
  MYSQL_DATABASE  (default: zaqsa_hospital)
  MYSQL_SSL       (1/true/yes/required to enable TLS, e.g. for TiDB Cloud)
"""

import argparse
import os
import re
import ssl
import sys
import pymysql

# MySQL / TiDB error & warning codes treated as idempotent skips
SKIP_CODES = {
    1050,  # Table already exists
    1060,  # Duplicate column name
    1061,  # Duplicate key name
}


def load_dotenv(path=".env"):
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


def split_sql_statements(sql_text):
    """Split SQL text on semicolons outside quotes and comments."""
    statements = []
    buf = []
    i = 0
    n = len(sql_text)
    quote = None

    while i < n:
        ch = sql_text[i]
        nxt = sql_text[i + 1] if i + 1 < n else ""

        if quote:
            buf.append(ch)
            if ch == "\\" and nxt:
                buf.append(nxt)
                i += 2
                continue
            if ch == quote:
                quote = None
            i += 1
            continue

        # Line comment: -- ... or # ...
        if (ch == "-" and nxt == "-") or ch == "#":
            nl = sql_text.find("\n", i)
            i = n if nl == -1 else nl + 1
            continue

        # Block comment: /* ... */
        if ch == "/" and nxt == "*":
            end = sql_text.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue

        if ch in ("'", '"', "`"):
            quote = ch
            buf.append(ch)
            i += 1
            continue

        if ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
            i += 1
            continue

        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


def summarize_stmt(stmt, limit=68):
    one_line = re.sub(r"\s+", " ", stmt).strip()
    return one_line if len(one_line) <= limit else one_line[: limit - 3] + "..."


def is_skip_reason(code, msg):
    if code in SKIP_CODES:
        return True
    low = (msg or "").lower()
    return (
        "duplicate column" in low
        or "already exists" in low
        or "duplicate key name" in low
    )


def main():
    parser = argparse.ArgumentParser(description="Run a SQL migration file statement by statement.")
    parser.add_argument("migration_file", help="Path to the .sql migration file")
    args = parser.parse_args()

    if not os.path.isfile(args.migration_file):
        print(f"ERROR: Migration file not found: {args.migration_file}", file=sys.stderr)
        sys.exit(1)

    load_dotenv()
    password = os.environ.get("MYSQL_PASSWORD", "")
    if not password:
        print("ERROR: MYSQL_PASSWORD environment variable is required.", file=sys.stderr)
        sys.exit(1)

    host = os.environ.get("MYSQL_HOST", "127.0.0.1")
    port = int(os.environ.get("MYSQL_PORT", "3306"))
    user = os.environ.get("MYSQL_USER", "root")
    database = os.environ.get("MYSQL_DATABASE", "zaqsa_hospital")
    ssl_flag = os.environ.get("MYSQL_SSL", "").strip().lower() in {"1", "true", "yes", "required"}

    with open(args.migration_file, "r", encoding="utf-8") as fh:
        statements = split_sql_statements(fh.read())

    if not statements:
        print("No SQL statements found.")
        return

    connect_kwargs = {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "database": database,
        "charset": "utf8mb4",
        "autocommit": True,
        "connect_timeout": 20,
    }
    if ssl_flag:
        ctx = ssl.create_default_context()
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        connect_kwargs["ssl"] = ctx

    conn = pymysql.connect(**connect_kwargs)
    ok_count = 0
    skip_count = 0

    try:
        with conn.cursor() as cur:
            total = len(statements)
            for idx, stmt in enumerate(statements, start=1):
                label = summarize_stmt(stmt)
                try:
                    mod_null = re.match(
                        r"^\s*ALTER\s+TABLE\s+`?(\w+)`?\s+MODIFY\s+COLUMN\s+`?(\w+)`?\s+(?!.*\bNOT\s+NULL\b).*\bNULL\b\s*$",
                        stmt,
                        re.IGNORECASE | re.DOTALL,
                    )
                    if mod_null:
                        cur.execute(
                            "SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS "
                            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s AND COLUMN_NAME = %s",
                            (mod_null.group(1), mod_null.group(2)),
                        )
                        row = cur.fetchone()
                        if row and str(row[0]).upper() == "YES":
                            skip_count += 1
                            print(
                                f"SKIPPED [{idx}/{total}] {label} (Column '{mod_null.group(2)}' already nullable)"
                            )
                            continue
                    cur.execute(stmt)
                    cur.execute("SHOW WARNINGS")
                    warnings = cur.fetchall()
                    skip_msg = next(
                        (w[2] for w in warnings if is_skip_reason(w[1], str(w[2]))),
                        None,
                    )
                    if skip_msg is not None:
                        skip_count += 1
                        print(f"SKIPPED [{idx}/{total}] {label} ({skip_msg})")
                    else:
                        ok_count += 1
                        print(f"OK      [{idx}/{total}] {label}")
                except pymysql.MySQLError as err:
                    code = err.args[0] if err.args else 0
                    msg = str(err.args[1]) if len(err.args) > 1 else str(err)
                    if is_skip_reason(code, msg):
                        skip_count += 1
                        print(f"SKIPPED [{idx}/{total}] {label} ({msg})")
                    else:
                        safe_msg = msg.replace(password, "***") if password else msg
                        print(f"ERROR   [{idx}/{total}] {label}: [{code}] {safe_msg}", file=sys.stderr)
                        sys.exit(1)
    finally:
        conn.close()

    print(f"Migration complete: ok={ok_count}, skipped={skip_count}, total={len(statements)}")


if __name__ == "__main__":
    main()
