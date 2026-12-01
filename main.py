"""FastAPI service for the SOMA academic demonstration."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import sqlite3
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional
from urllib.parse import quote
from urllib.request import Request, urlopen
from xml.sax.saxutils import escape

import numpy as np
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ml_engine import GlucoseLSTM, warm_up_anomaly_detector, warm_up_glucose_model

DistressLevel = Optional[Literal["mild", "moderate", "severe"]]
DISTRESS_RISK_ADJUSTMENTS = {"mild": 4.0, "moderate": 10.0, "severe": 18.0}
DATABASE_PATH = os.getenv(
    "SOMA_DATABASE_PATH",
    str(Path(__file__).with_name("soma_demo.db")),
)
logger = logging.getLogger("soma.emergency")


@contextmanager
def _database_connection():
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


class VitalSnapshot(BaseModel):
    timestamp: Optional[str] = Field(default=None, max_length=40)
    glucose: Optional[float] = Field(default=None, ge=40, le=400)
    heart_rate: float = Field(ge=20, le=250)
    spo2: float = Field(ge=50, le=100)
    systolic_bp: float = Field(ge=50, le=300)
    diastolic_bp: float = Field(ge=30, le=200)


class TelemetryPayload(BaseModel):
    user_id: str = Field(default="demo-user", max_length=100)
    patient_record_id: Optional[str] = Field(default=None, max_length=100)
    profile: str = Field(default="Diabetes", max_length=40)
    glucose: Optional[float] = Field(default=None, ge=40, le=400)
    glucose_history: Optional[list[float]] = Field(default=None, max_length=120)
    heart_rate: float = Field(ge=20, le=250)
    spo2: float = Field(ge=50, le=100)
    systolic_bp: float = Field(ge=50, le=300)
    diastolic_bp: float = Field(ge=30, le=200)
    mental_health_distress: DistressLevel = None


class EmergencyPayload(BaseModel):
    user_id: str = Field(default="demo-user", max_length=100)
    patient_record_id: Optional[str] = Field(default=None, max_length=100)
    name: str = Field(default="SOMA user", max_length=100)
    relative_phone_number: Optional[str] = Field(default=None, max_length=30)
    hospital_dispatch_phone_number: Optional[str] = Field(default=None, max_length=30)
    risk_score: float = Field(default=0.0, ge=0, le=100)
    manual_trigger: bool = False
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    message: str = Field(default="Emergency assistance requested.", max_length=500)
    mental_health_distress: DistressLevel = None
    vital_history: list[VitalSnapshot] = Field(default_factory=list, max_length=20)


def _initialize_database() -> None:
    """Create the append-only demo activity table if it does not exist."""
    database_path = Path(DATABASE_PATH)
    database_path.parent.mkdir(parents=True, exist_ok=True)
    with _database_connection() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS activity_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                user_id TEXT NOT NULL,
                patient_record_id TEXT,
                kind TEXT NOT NULL,
                risk_score REAL,
                data_json TEXT NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS activity_log_user_created "
            "ON activity_log (user_id, created_at DESC)"
        )


def _store_activity(
    kind: str,
    user_id: str,
    patient_record_id: Optional[str],
    risk_score: Optional[float],
    data: dict,
) -> dict:
    _initialize_database()
    created_at = datetime.now(timezone.utc).isoformat()
    with _database_connection() as connection:
        cursor = connection.execute(
            """
            INSERT INTO activity_log
                (created_at, user_id, patient_record_id, kind, risk_score, data_json)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (created_at, user_id, patient_record_id, kind, risk_score, json.dumps(data)),
        )
        entry_id = cursor.lastrowid
    return {
        "id": entry_id,
        "created_at": created_at,
        "user_id": user_id,
        "patient_record_id": patient_record_id,
        "kind": kind,
        "risk_score": risk_score,
        "data": data,
    }


def _read_activity(user_id: str, limit: int) -> list[dict]:
    _initialize_database()
    with _database_connection() as connection:
        rows = connection.execute(
            """
            SELECT id, created_at, user_id, patient_record_id, kind, risk_score, data_json
            FROM activity_log
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    return [
        {
            "id": row[0],
            "created_at": row[1],
            "user_id": row[2],
            "patient_record_id": row[3],
            "kind": row[4],
            "risk_score": row[5],
            "data": json.loads(row[6]),
        }
        for row in rows
    ]


def _adjust_risk_for_distress(risk: dict, distress: DistressLevel) -> dict:
    """Apply a modest, explicit demo adjustment; never interpret it as diagnosis."""
    adjustment = DISTRESS_RISK_ADJUSTMENTS.get(distress, 0.0)
    return {
        **risk,
        "risk_score": round(min(100.0, risk["risk_score"] + adjustment), 1),
        "is_anomaly": bool(risk["is_anomaly"] or risk["risk_score"] + adjustment >= 50.0),
        "mental_health_distress": distress,
        "mental_health_adjustment": adjustment,
    }


def _models():
    """Return the service's ready-to-use models, including for test clients."""
    if app.state.glucose_model is None:
        app.state.glucose_model = warm_up_glucose_model(GlucoseLSTM())
        app.state.anomaly_detector = warm_up_anomaly_detector()
    return app.state.glucose_model, app.state.anomaly_detector


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await asyncio.to_thread(_initialize_database)
    _models()
    yield


app = FastAPI(
    title="SOMA Medical Assistance API",
    description="Academic demo service; not for clinical decision-making.",
    version="1.0.0",
    lifespan=lifespan,
)
app.state.glucose_model = None
app.state.anomaly_detector = None

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:8081",
        "http://127.0.0.1:8081",
        "http://localhost:19006",
        "http://127.0.0.1:19006",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def build_maps_url(latitude: Optional[float], longitude: Optional[float]) -> Optional[str]:
    """Build a shareable Google Maps URL with a fallback for demos."""
    if latitude is None or longitude is None:
        latitude = 21.1458
        longitude = 79.0882
    return f"https://www.google.com/maps/search/?api=1&query={latitude:.6f}%2C{longitude:.6f}"



def _post_form(url: str, data: dict[str, str], headers: dict[str, str]) -> dict:
    encoded = "&".join(f"{quote(key)}={quote(value)}" for key, value in data.items()).encode()
    request = Request(url, data=encoded, headers=headers, method="POST")
    with urlopen(request, timeout=8) as response:
        return {"status_code": response.status, "body": response.read(2048).decode("utf-8", "replace")}


def dispatch_twilio_sms(phone_number: Optional[str], message: str) -> dict:
    """Send SMS via Twilio when credentials exist; otherwise report a demo mock."""
    if not phone_number:
        return {"status": "skipped", "channel": "twilio_sms", "reason": "recipient not configured"}
    account_sid = os.getenv("TWILIO_ACCOUNT_SID")
    auth_token = os.getenv("TWILIO_AUTH_TOKEN")
    from_number = os.getenv("TWILIO_FROM_NUMBER")
    if not (account_sid and auth_token and from_number):
        return {"status": "simulated", "channel": "twilio_sms"}
    token = base64.b64encode(f"{account_sid}:{auth_token}".encode()).decode()
    try:
        result = _post_form(
            f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json",
            {"To": phone_number, "From": from_number, "Body": message},
            {"Authorization": f"Basic {token}", "Content-Type": "application/x-www-form-urlencoded"},
        )
        return {"status": "sent", "channel": "twilio_sms", **result}
    except Exception as exc:
        return {"status": "failed", "channel": "twilio_sms", "error": str(exc)}


def dispatch_twilio_voice(phone_number: Optional[str], message: str) -> dict:
    """Place a Twilio voice call with credentials, or simulate it for a demo."""
    if not phone_number:
        return {"status": "skipped", "channel": "twilio_voice", "reason": "recipient not configured"}
    account_sid = os.getenv("TWILIO_ACCOUNT_SID")
    auth_token = os.getenv("TWILIO_AUTH_TOKEN")
    from_number = os.getenv("TWILIO_FROM_NUMBER")
    if not (account_sid and auth_token and from_number):
        return {"status": "simulated", "channel": "twilio_voice"}
    token = base64.b64encode(f"{account_sid}:{auth_token}".encode()).decode()
    twiml = f"<Response><Say>{escape(message)}</Say></Response>"
    try:
        result = _post_form(
            f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Calls.json",
            {"To": phone_number, "From": from_number, "Twiml": twiml},
            {"Authorization": f"Basic {token}", "Content-Type": "application/x-www-form-urlencoded"},
        )
        return {"status": "sent", "channel": "twilio_voice", **result}
    except Exception as exc:
        return {"status": "failed", "channel": "twilio_voice", "error": str(exc)}


def dispatch_fcm_push(message: str, maps_url: Optional[str]) -> dict:
    """Send FCM HTTP v1 with an optional access token; mock otherwise."""
    project_id = os.getenv("FCM_PROJECT_ID")
    access_token = os.getenv("FCM_ACCESS_TOKEN")
    device_token = os.getenv("FCM_DEVICE_TOKEN")
    if not (project_id and access_token and device_token):
        return {"status": "simulated", "channel": "fcm_push"}
    import json

    body = json.dumps(
        {
            "message": {
                "token": device_token,
                "notification": {"title": "SOMA emergency alert", "body": message},
                "data": {"maps_url": maps_url or ""},
            }
        }
    ).encode()
    request = Request(
        f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send",
        data=body,
        headers={
            "Authorization": "Bearer " + access_token,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=8) as response:
            return {"status": "sent", "channel": "fcm_push", "status_code": response.status}
    except Exception as exc:
        return {"status": "failed", "channel": "fcm_push", "error": str(exc)}


@app.post("/api/v1/telemetry/ingest")
async def ingest_telemetry(payload: TelemetryPayload) -> dict:
    glucose_model, anomaly_detector = _models()
    if payload.glucose_history is not None:
        history = payload.glucose_history.copy()
        if payload.glucose is not None:
            history.append(payload.glucose)
    elif payload.glucose is not None:
        history = [payload.glucose]
    else:
        history = []

    if history and not np.isfinite(np.asarray(history, dtype=float)).all():
        raise HTTPException(status_code=422, detail="Glucose history must contain finite values")

    forecast = None
    if history:
        forecast = await asyncio.to_thread(glucose_model.predict, history)

    try:
        anomaly = _adjust_risk_for_distress(
            anomaly_detector.predict_risk(
                [payload.heart_rate, payload.spo2, payload.systolic_bp, payload.diastolic_bp]
            ),
            payload.mental_health_distress,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    analysis = {
        "user_id": payload.user_id,
        "patient_record_id": payload.patient_record_id,
        "profile": payload.profile,
        "glucose": payload.glucose,
        "heart_rate": payload.heart_rate,
        "spo2": payload.spo2,
        "systolic_bp": payload.systolic_bp,
        "diastolic_bp": payload.diastolic_bp,
        "mental_health_distress": payload.mental_health_distress,
        "glucose_forecast_mg_dl": forecast,
        "risk": anomaly,
        "clinical_note": "Demo estimate only; not a diagnosis or substitute for professional care.",
    }
    entry = await asyncio.to_thread(
        _store_activity,
        "telemetry",
        payload.user_id,
        payload.patient_record_id,
        anomaly["risk_score"],
        analysis,
    )
    return {**analysis, "entry_id": entry["id"], "created_at": entry["created_at"]}


@app.get("/api/v1/history")
async def get_history(
    user_id: str = "demo-user",
    limit: int = Query(default=50, ge=1, le=100),
) -> dict:
    entries = await asyncio.to_thread(_read_activity, user_id, limit)
    return {"user_id": user_id, "entries": entries}


@app.post("/api/v1/emergency/dispatch")
async def emergency_dispatch(payload: EmergencyPayload) -> dict:
    _, anomaly_detector = _models()
    history = [snapshot.model_dump() for snapshot in payload.vital_history]
    effective_risk = payload.risk_score
    if payload.vital_history:
        latest = payload.vital_history[-1]
        calculated_risk = _adjust_risk_for_distress(
            anomaly_detector.predict_risk(
                [latest.heart_rate, latest.spo2, latest.systolic_bp, latest.diastolic_bp]
            ),
            payload.mental_health_distress,
        )
        effective_risk = max(effective_risk, calculated_risk["risk_score"])
    if effective_risk < 85.0 and not payload.manual_trigger:
        raise HTTPException(
            status_code=409,
            detail="Automated dispatch requires a risk score of at least 85.0",
        )

    maps_url = build_maps_url(payload.latitude, payload.longitude)
    message = payload.message
    message += f"\nPatient record: {payload.patient_record_id or 'not provided'}."
    if payload.mental_health_distress:
        message += f"\nMental health distress: {payload.mental_health_distress}."
    if maps_url:
        message = f"{message} Location: {maps_url}"
    if history:
        # Include a compact, recent snapshot trail in both SMS and call payloads.
        message += "\nRecent vitals: " + json.dumps(history[-5:], separators=(",", ":"))
    if payload.name:
        message = f"{payload.name}: {message}"

    recipients = [
        {
            "role": "relative",
            "phone_number": payload.relative_phone_number,
            "channels": ("twilio_sms", "twilio_voice"),
        },
        {
            "role": "hospital_dispatch",
            "phone_number": payload.hospital_dispatch_phone_number,
            "channels": ("twilio_sms",),
        },
    ]
    notification_jobs = [
        (
            recipient,
            channel,
            asyncio.to_thread(
                dispatch_twilio_sms if channel == "twilio_sms" else dispatch_twilio_voice,
                recipient["phone_number"],
                message,
            ),
        )
        for recipient in recipients
        for channel in recipient["channels"]
    ]

    audit_payload = {
        "event": "soma_emergency_dispatch",
        "user_id": payload.user_id,
        "patient_record_id": payload.patient_record_id,
        "risk_score": effective_risk,
        "manual_trigger": payload.manual_trigger,
        "mental_health_distress": payload.mental_health_distress,
        "latest_vitals": history[-1] if history else None,
        "google_maps_tracking_url": maps_url,
        "dispatch_message": message,
        "parallel_recipients": [
            {
                "role": recipient["role"],
                "phone_number": _mask_phone(recipient["phone_number"]),
                "channels": list(recipient["channels"]),
                "message": message,
            }
            for recipient in recipients
        ],
    }
    logger.info("Emergency dispatch audit: %s", json.dumps(audit_payload, separators=(",", ":")))

    notification_results = await asyncio.gather(
        *(job for _, _, job in notification_jobs),
        asyncio.to_thread(dispatch_fcm_push, message, maps_url),
    )
    notifications = [
        {
            "recipient": recipient["role"],
            "phone_number": recipient["phone_number"],
            "channel": channel,
            **notification_results[index],
        }
        for index, (recipient, channel, _) in enumerate(notification_jobs)
    ]
    notifications.append(notification_results[-1])
    logger.info(
        "Emergency dispatch results: %s",
        json.dumps(
            {
                "user_id": payload.user_id,
                "patient_record_id": payload.patient_record_id,
                "notifications": [
                    {
                        "recipient": item.get("recipient", "push"),
                        "phone_number": _mask_phone(item.get("phone_number")),
                        "channel": item["channel"],
                        "status": item["status"],
                    }
                    for item in notifications
                ],
            },
            separators=(",", ":"),
        ),
    )

    dispatch = {
        "accepted": True,
        "dispatch_id": f"soma-{payload.user_id}-{int(asyncio.get_running_loop().time() * 1000)}",
        "risk_score": effective_risk,
        "manual_trigger": payload.manual_trigger,
        "maps_url": maps_url,
        "notifications": notifications,
        "demo_mode": all(
            item["status"] in ("simulated", "skipped")
            for item in notifications
        ),
    }
    await asyncio.to_thread(
        _store_activity,
        "emergency",
        payload.user_id,
        payload.patient_record_id,
        effective_risk,
        {
            "dispatch_id": dispatch["dispatch_id"],
            "risk_score": effective_risk,
            "maps_url": maps_url,
            "notification_status": [
                {"recipient": item.get("recipient", "push"), "channel": item["channel"], "status": item["status"]}
                for item in notifications
            ],
            "name": payload.name,
            "mental_health_distress": payload.mental_health_distress,
            "vital_history": history,
        },
    )
    return dispatch


def _mask_phone(phone_number: Optional[str]) -> Optional[str]:
    """Keep the dispatch audit useful without exposing full contact numbers."""
    if not phone_number:
        return None
    visible = phone_number[-4:]
    return f"{'*' * max(0, len(phone_number) - len(visible))}{visible}"


@app.get("/api/v1/health")
async def health_check() -> dict:
    ready = app.state.glucose_model is not None and app.state.anomaly_detector is not None
    return {"status": "ok", "service": "soma-api", "models_ready": ready}
