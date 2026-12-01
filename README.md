# SOMA — Smart Online Medical Assistance

**SOMA** is an end-to-end, multi-variate physiological telemetry anomaly detection and emergency dispatch prototype designed for real-time patient health monitoring. By combining unsupervised anomaly detection with neural time-series evaluation, SOMA identifies critical vital-sign deviations early and triggers automated emergency alerts.

---

## System Architecture & Workflow

1. **Telemetry Ingestion (`App.js` $\rightarrow$ `main.py`):** Simulated or live multi-variate patient vitals (heart rate, SpO2, systolic/diastolic blood pressure, body temperature) are streamed from the mobile client to an asynchronous FastAPI endpoint.
2. **ML Inference Engine (`ml_engine.py`):** Incoming telemetry payloads are normalized and evaluated by a hybrid anomaly detection pipeline powered by **PyTorch** and **Scikit-Learn (Isolation Forest)** to distinguish transient noise from genuine medical emergencies.
3. **Persistence & Alert Dispatch (`soma_demo.db`):** Telemetry logs, anomaly confidence scores, and emergency escalation states are persisted in **SQLite**, returning real-time risk classifications and dispatch triggers to the user interface.

---

## Project File Structure

```text
SOMA/
├── App.js                 # React Native / Expo mobile client & live telemetry dashboard
├── main.py                # FastAPI asynchronous REST server & API routing layer
├── ml_engine.py           # PyTorch & Isolation Forest multi-variate anomaly detection engine
├── soma_demo.db           # SQLite relational database for telemetry logs & alert history
├── package.json           # Node.js / Expo dependencies and scripts
├── package-lock.json      # Locked frontend dependency tree
└── README.md              # Project documentation
