"""
Report Service — FastAPI (Python 3.12)
Generates operational, clinical, and financial reports.
Exports to PDF/Excel and stores in MinIO.
"""

import io
import logging
import ssl
from datetime import date, timedelta
from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import quote_plus

import pandas as pd
from fastapi import FastAPI, HTTPException, Query, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from pydantic_settings import BaseSettings
from sqlalchemy import create_engine, text
from minio import Minio
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
from prometheus_fastapi_instrumentator import Instrumentator

class Settings(BaseSettings):
    mysql_url: str = ""
    mysql_host: str = ""
    mysql_port: int = 3306
    mysql_user: str = ""
    mysql_password: str = ""
    mysql_database: str = "zaqsa_hospital"
    mysql_ssl: str = ""
    mysql_ssl_mode: str = ""
    redis_url: str = ""
    minio_endpoint: str = ""
    minio_access_key: str = ""
    minio_secret_key: str = ""
    minio_bucket: str = "zaqsa-reports"
    frontend_url: str = ""
    cors_origins: str = ""
    node_env: str = "production"
    enable_docs: bool = False
    class Config:
        env_file = ".env"

settings = Settings()
logger = logging.getLogger("report-service")
logging.basicConfig(level=logging.INFO)


def build_mysql_url() -> str:
    if settings.mysql_url:
        return settings.mysql_url
    if settings.mysql_host and settings.mysql_user:
        user = quote_plus(settings.mysql_user)
        password = quote_plus(settings.mysql_password)
        db = settings.mysql_database or "zaqsa_hospital"
        return f"mysql+pymysql://{user}:{password}@{settings.mysql_host}:{settings.mysql_port}/{db}"
    raise RuntimeError(
        "Configure MYSQL_URL or MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE."
    )


def build_connect_args() -> dict:
    ssl_flag = (settings.mysql_ssl or settings.mysql_ssl_mode or "").strip().lower()
    if ssl_flag in {"1", "true", "yes", "required", "verify_ca", "verify_identity"}:
        try:
            import certifi
            ctx = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            ctx = ssl.create_default_context()
        return {"ssl": ctx}
    return {}


engine = create_engine(
    build_mysql_url(),
    pool_pre_ping=True,
    pool_size=5,
    pool_recycle=280,
    connect_args=build_connect_args(),
)
minio_client = (
    Minio(
        settings.minio_endpoint.replace("http://", "").replace("https://", ""),
        access_key=settings.minio_access_key,
        secret_key=settings.minio_secret_key,
        secure=settings.minio_endpoint.startswith("https://"),
    )
    if settings.minio_endpoint and settings.minio_access_key and settings.minio_secret_key
    else None
)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure MinIO bucket exists when optional object storage is configured
    if minio_client:
        try:
            if not minio_client.bucket_exists(settings.minio_bucket):
                minio_client.make_bucket(settings.minio_bucket)
        except Exception as e:
            logger.warning(f"MinIO optional bucket init skipped: {e}")
    yield

_docs_enabled = settings.enable_docs and settings.node_env != "production"
app = FastAPI(
    title="ZAQSA Report Service",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)

_allowed_origins = [
    o.strip()
    for o in [settings.frontend_url, *settings.cors_origins.split(",")]
    if o.strip() and not (settings.node_env == "production" and o.strip() == "*")
]
if settings.node_env != "production":
    _allowed_origins.extend(["http://localhost:3001", "http://localhost:5173"])
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(dict.fromkeys(_allowed_origins)),
    allow_credentials=True,
    allow_methods=["GET"],
    allow_headers=["Authorization", "Content-Type"],
)

Instrumentator().instrument(app).expose(app)

# ── Helpers ───────────────────────────────────────────────────────────────────
def run_query(sql: str, params: dict) -> pd.DataFrame:
    with engine.connect() as conn:
        return pd.read_sql(text(sql), conn, params=params)

def df_to_pdf_bytes(title: str, df: pd.DataFrame) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4)
    styles = getSampleStyleSheet()
    elements = [Paragraph(title, styles['Title'])]
    if df.empty:
        elements.append(Paragraph("No data found.", styles['Normal']))
    else:
        data = [df.columns.tolist()] + df.astype(str).values.tolist()
        t = Table(data, repeatRows=1)
        t.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1a73e8')),
            ('TEXTCOLOR',  (0, 0), (-1, 0), colors.white),
            ('FONTSIZE',   (0, 0), (-1, 0), 9),
            ('FONTSIZE',   (0, 1), (-1, -1), 8),
            ('GRID',       (0, 0), (-1, -1), 0.5, colors.grey),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f8f9fa')]),
        ]))
        elements.append(t)
    doc.build(elements)
    return buf.getvalue()

# ── Endpoints ─────────────────────────────────────────────────────────────────
@app.get("/health")
async def health():
    return {"status": "UP", "service": "report-service"}

@app.get("/reports/revenue-summary")
async def revenue_summary(
    from_date: Optional[date] = Query(default=None),
    to_date: Optional[date]   = Query(default=None),
    branch_id: Optional[int] = Query(default=None),
    format: str     = Query(default="json", regex="^(json|excel|pdf)$"),
    x_tenant_id: str = Header(...),
):
    today = date.today()
    effective_from = from_date or (today - timedelta(days=30))
    effective_to = to_date or today
    sql = """
        SELECT
            DATE(i.issued_at)           AS invoice_date,
            COALESCE(b.name, 'Main Branch') AS branch,
            COUNT(DISTINCT i.id)        AS invoice_count,
            ROUND(COALESCE(SUM(i.gross_amount), 0), 2) AS gross_total,
            ROUND(COALESCE(SUM(i.paid_amount), 0), 2)  AS collected,
            ROUND(COALESCE(SUM(i.balance_due), 0), 2)  AS outstanding,
            i.payer_type
        FROM invoices i
        LEFT JOIN branches b
          ON b.id = CAST(CONV(RIGHT(HEX(i.branch_id), 12), 16, 10) AS UNSIGNED)
        WHERE CAST(CONV(RIGHT(HEX(i.tenant_id), 12), 16, 10) AS UNSIGNED) = :tenant_id
          AND DATE(i.issued_at) BETWEEN :from_date AND :to_date
          AND (:branch_id IS NULL OR CAST(CONV(RIGHT(HEX(i.branch_id), 12), 16, 10) AS UNSIGNED) = :branch_id)
          AND i.status NOT IN ('CANCELLED')
        GROUP BY DATE(i.issued_at), COALESCE(b.name, 'Main Branch'), i.payer_type
        ORDER BY invoice_date DESC
    """
    df = run_query(sql, {"tenant_id": int(x_tenant_id), "from_date": effective_from,
                          "to_date": effective_to, "branch_id": branch_id})
    if format == "json":
        return df.to_dict(orient="records")
    elif format == "excel":
        buf = io.BytesIO()
        df.to_excel(buf, index=False)
        buf.seek(0)
        return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                 headers={"Content-Disposition": "attachment; filename=revenue_summary.xlsx"})
    else:
        pdf_bytes = df_to_pdf_bytes("Revenue Summary", df)
        return StreamingResponse(io.BytesIO(pdf_bytes), media_type="application/pdf",
                                 headers={"Content-Disposition": "attachment; filename=revenue_summary.pdf"})

@app.get("/reports/bed-occupancy")
async def bed_occupancy(
    report_date: Optional[date] = Query(default=None),
    branch_id: Optional[int] = Query(default=None),
    x_tenant_id: str = Header(...),
):
    ipd_sql = """
        SELECT
            w.name                     AS ward,
            w.ward_type,
            COUNT(b.id)                AS total_beds,
            SUM(b.status = 'OCCUPIED') AS occupied,
            SUM(b.status = 'AVAILABLE') AS available,
            ROUND(SUM(b.status = 'OCCUPIED') / COUNT(b.id) * 100, 1) AS occupancy_pct
        FROM beds b
        JOIN wards w ON w.id = b.ward_id
        WHERE CAST(w.tenant_id AS UNSIGNED) = :tenant_id
          AND (:branch_id IS NULL OR CAST(b.branch_id AS UNSIGNED) = :branch_id)
          AND b.is_active = 1
        GROUP BY w.name, w.ward_type
        ORDER BY occupancy_pct DESC
    """
    df = run_query(ipd_sql, {"tenant_id": int(x_tenant_id), "branch_id": branch_id})
    return df.to_dict(orient="records")

@app.get("/reports/opd-statistics")
async def opd_statistics(
    from_date: Optional[date] = Query(default=None),
    to_date: Optional[date]   = Query(default=None),
    x_tenant_id: str = Header(...),
):
    today = date.today()
    effective_from = from_date or (today - timedelta(days=30))
    effective_to = to_date or (today + timedelta(days=30))
    sql = """
        SELECT
            visit_date,
            department,
            CAST(SUM(total_cnt) AS SIGNED)     AS total_appointments,
            CAST(SUM(completed_cnt) AS SIGNED) AS completed,
            CAST(SUM(no_show_cnt) AS SIGNED)   AS no_show,
            CAST(SUM(cancelled_cnt) AS SIGNED) AS cancelled
        FROM (
            SELECT
                DATE(a.appointment_date) AS visit_date,
                COALESCE(d.name, IF(a.department_id IS NOT NULL, CONCAT('Dept #', a.department_id), 'General OPD')) AS department,
                COUNT(*) AS total_cnt,
                SUM(a.status = 'COMPLETED') AS completed_cnt,
                SUM(a.status = 'NO_SHOW') AS no_show_cnt,
                SUM(a.status = 'CANCELLED') AS cancelled_cnt
            FROM appointments a
            LEFT JOIN departments d ON d.id = a.department_id
            WHERE CAST(a.tenant_id AS UNSIGNED) = :tenant_id
              AND a.appointment_date BETWEEN :from_date AND :to_date
            GROUP BY DATE(a.appointment_date), COALESCE(d.name, IF(a.department_id IS NOT NULL, CONCAT('Dept #', a.department_id), 'General OPD'))

            UNION ALL

            SELECT
                DATE(qt.queue_date) AS visit_date,
                COALESCE(d.name, IF(qt.department_id IS NOT NULL, CONCAT('Dept #', qt.department_id), 'General OPD')) AS department,
                COUNT(*) AS total_cnt,
                SUM(qt.status = 'COMPLETED') AS completed_cnt,
                SUM(qt.status = 'SKIPPED') AS no_show_cnt,
                SUM(qt.status = 'CANCELLED') AS cancelled_cnt
            FROM queue_tokens qt
            LEFT JOIN departments d ON d.id = qt.department_id
            WHERE CAST(qt.tenant_id AS UNSIGNED) = :tenant_id
              AND qt.queue_date BETWEEN :from_date AND :to_date
            GROUP BY DATE(qt.queue_date), COALESCE(d.name, IF(qt.department_id IS NOT NULL, CONCAT('Dept #', qt.department_id), 'General OPD'))
        ) combined
        GROUP BY visit_date, department
        ORDER BY visit_date DESC, department ASC
    """
    df = run_query(sql, {"tenant_id": int(x_tenant_id), "from_date": effective_from, "to_date": effective_to})
    return df.to_dict(orient="records")

@app.get("/reports/pharmacy-stock-alert")
async def stock_alert(
    x_tenant_id: str = Header(...),
):
    """Items at or below reorder level across all locations."""
    sql = """
        SELECT
            sl.name                AS location,
            si.item_name,
            si.batch_number,
            si.expiry_date,
            si.quantity,
            dm.reorder_level,
            CASE
                WHEN si.expiry_date <= CURDATE() + INTERVAL 30 DAY THEN 'EXPIRY_SOON'
                WHEN si.quantity <= dm.reorder_level                THEN 'REORDER_NEEDED'
                ELSE 'OK'
            END                    AS alert_type
        FROM stock_items si
        JOIN stock_locations sl ON sl.id = si.location_id
        JOIN branches br ON br.id = sl.branch_id
        LEFT JOIN drug_master dm ON dm.id = si.drug_id
        WHERE br.tenant_id = :tenant_id
          AND (si.quantity <= IFNULL(dm.reorder_level, 10)
               OR si.expiry_date <= CURDATE() + INTERVAL 30 DAY)
        ORDER BY alert_type, si.expiry_date
    """
    df = run_query(sql, {"tenant_id": int(x_tenant_id)})
    return df.to_dict(orient="records")
