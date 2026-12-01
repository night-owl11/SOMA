# SOMA — Smart Online Medical Assistance

**SOMA** is an end-to-end, multi-variate physiological telemetry anomaly detection and emergency dispatch prototype designed for real-time patient health monitoring. By combining unsupervised anomaly detection with neural time-series evaluation, SOMA identifies critical vital-sign deviations early and triggers automated emergency alerts.

---

## System Architecture & Workflow

1. **Telemetry Ingestion (`App.js` -> `main.py`):** Simulated or live multi-variate patient vitals (heart rate, SpO2, systolic/diastolic blood pressure, body temperature) are streamed from the mobile client to an asynchronous FastAPI endpoint.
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
```

---

## Key Features

- **Multi-Variate Anomaly Detection:** Evaluates correlated physiological signals simultaneously rather than relying on static single-threshold rules, reducing false alarms.
- **Low-Latency FastAPI Backend:** Asynchronous request handling with Uvicorn ensures sub-second telemetry ingestion and real-time inference responses.
- **Automated Emergency Escalation:** Flags high-risk anomaly windows and logs incident snapshots into SQLite for rapid responder review.
- **Cross-Platform Mobile Interface:** Built with React Native and Expo for live vital tracking, status visualization, and manual/automated SOS triggers.

---

## Tech Stack

- **AI & Machine Learning:** Python, PyTorch, Scikit-Learn (Isolation Forest), NumPy, Pandas
- **Backend & Database:** FastAPI, Uvicorn, SQLite3
- **Frontend:** React Native, Expo, JavaScript

---

## Quick Start

### 1. Start the FastAPI & ML Backend
```bash
pip install fastapi uvicorn torch scikit-learn numpy pandas
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Launch the React Native / Expo Client
```bash
npm install
npx expo start
```
