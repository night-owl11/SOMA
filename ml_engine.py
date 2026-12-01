"""Small, synthetic-data-backed ML components for the SOMA demo.

The models here are for an academic demonstration only. They are not a
medical device and must not be used to diagnose or treat a health condition.
"""

from __future__ import annotations

from typing import Iterable

import numpy as np
import pandas as pd
import torch
from sklearn.ensemble import IsolationForest
from torch import nn
from torch.utils.data import DataLoader, TensorDataset


class GlucoseLSTM(nn.Module):
    """Forecast glucose at 30 and 60 minutes from a recent CGM-like window."""

    def __init__(
        self,
        input_size: int = 1,
        hidden_size: int = 32,
        num_layers: int = 1,
        output_steps: int = 2,
    ) -> None:
        super().__init__()
        self.output_steps = output_steps
        self.lstm = nn.LSTM(
            input_size=input_size,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
        )
        self.head = nn.Sequential(
            nn.Linear(hidden_size, hidden_size // 2),
            nn.ReLU(),
            nn.Linear(hidden_size // 2, output_steps),
        )

    def forward(self, sequence: torch.Tensor) -> torch.Tensor:
        _, (hidden, _) = self.lstm(sequence)
        return self.head(hidden[-1])

    @staticmethod
    def _prepare_window(glucose_history: Iterable[float]) -> np.ndarray:
        values = np.asarray(list(glucose_history), dtype=np.float32).reshape(-1)
        if values.size == 0:
            raise ValueError("glucose_history must contain at least one reading")
        if not np.isfinite(values).all():
            raise ValueError("glucose_history must contain only finite numbers")

        # Keep a fixed sequence length and scale plausible readings to [0, 1].
        window_size = 12
        values = np.clip(values, 40.0, 400.0)
        if values.size < window_size:
            values = np.pad(values, (window_size - values.size, 0), mode="edge")
        else:
            values = values[-window_size:]
        return ((values - 40.0) / 360.0).reshape(1, window_size, 1)

    def predict(self, glucose_history: Iterable[float]) -> dict[str, float]:
        """Return the 30- and 60-minute estimates in mg/dL."""
        sequence = torch.from_numpy(self._prepare_window(glucose_history))
        self.eval()
        with torch.inference_mode():
            scaled = self(sequence).cpu().numpy()[0]
        estimates = np.clip(scaled * 360.0 + 40.0, 40.0, 400.0)
        return {
            "30_min": round(float(estimates[0]), 1),
            "60_min": round(float(estimates[-1]), 1),
        }


def make_glucose_training_data(
    sample_count: int = 512,
    sequence_length: int = 12,
    seed: int = 7,
) -> tuple[torch.Tensor, torch.Tensor]:
    """Generate smooth, noisy glucose traces with two future targets."""
    rng = np.random.default_rng(seed)
    x = np.empty((sample_count, sequence_length, 1), dtype=np.float32)
    y = np.empty((sample_count, 2), dtype=np.float32)
    for index in range(sample_count):
        baseline = rng.uniform(85.0, 190.0)
        slope = rng.normal(0.0, 2.0)
        trace_length = sequence_length + 6 + int(rng.integers(0, 5))
        values = baseline + slope * np.arange(trace_length)
        values += rng.normal(0.0, 5.0, trace_length)
        values = np.clip(values, 45.0, 380.0)
        windows, targets = generate_sliding_windows(values, sequence_length)
        selected = int(rng.integers(0, len(windows)))
        x[index, :, 0] = windows[selected]
        y[index] = targets[selected]
    return torch.from_numpy(x), torch.from_numpy(y)


def generate_sliding_windows(
    glucose_values: Iterable[float],
    sequence_length: int = 12,
    horizons: tuple[int, int] = (3, 6),
) -> tuple[np.ndarray, np.ndarray]:
    """Create overlapping CGM input/target windows using fixed-range min-max scaling.

    Readings are assumed to arrive every ten minutes: horizons 3 and 6 map
    to 30- and 60-minute targets. The fixed 40-400 mg/dL range keeps inputs
    comparable between windows and matches the inference preprocessing.
    """
    values = pd.to_numeric(pd.Series(list(glucose_values)), errors="coerce").to_numpy(
        dtype=np.float32
    )
    if sequence_length < 1 or len(horizons) != 2 or any(step < 1 for step in horizons):
        raise ValueError("sequence_length and both forecast horizons must be positive")
    if values.size < sequence_length + max(horizons):
        raise ValueError("Not enough glucose readings for one input and target window")
    if not np.isfinite(values).all():
        raise ValueError("glucose_values must contain only finite numbers")

    values = (np.clip(values, 40.0, 400.0) - 40.0) / 360.0
    span = sequence_length + max(horizons)
    windows = np.lib.stride_tricks.sliding_window_view(values, span)
    targets_at = sequence_length + np.asarray(horizons, dtype=np.int64) - 1
    return windows[:, :sequence_length].copy(), windows[:, targets_at].copy()


def warm_up_glucose_model(
    model: GlucoseLSTM,
    epochs: int = 12,
    seed: int = 7,
) -> GlucoseLSTM:
    """Quick deterministic synthetic warm-up so inference is available offline."""
    torch.manual_seed(seed)
    torch.set_num_threads(1)
    features, targets = make_glucose_training_data(seed=seed)
    loader = DataLoader(TensorDataset(features, targets), batch_size=64, shuffle=True)
    optimizer = torch.optim.Adam(model.parameters(), lr=0.008)
    loss_function = nn.MSELoss()
    model.train()
    for _ in range(epochs):
        for batch_x, batch_y in loader:
            optimizer.zero_grad(set_to_none=True)
            loss = loss_function(model(batch_x), batch_y)
            loss.backward()
            optimizer.step()
    model.eval()
    return model


def evaluate_glucose_model(
    model: GlucoseLSTM,
    features: torch.Tensor,
    targets: torch.Tensor,
) -> dict[str, float]:
    """Report glucose RMSE and clinical-zone agreement for each forecast horizon."""
    if features.shape[0] == 0 or targets.shape[0] != features.shape[0]:
        raise ValueError("Evaluation features and targets must have matching, non-empty batches")
    model.eval()
    with torch.inference_mode():
        predictions = model(features).cpu().numpy() * 360.0 + 40.0
    actual = targets.cpu().numpy() * 360.0 + 40.0

    def clinical_zone(values: np.ndarray) -> np.ndarray:
        return np.where(values < 70.0, 0, np.where(values <= 180.0, 1, 2))

    metrics: dict[str, float] = {}
    horizon_labels = ("30_min", "60_min")
    for index, label in enumerate(horizon_labels):
        error = predictions[:, index] - actual[:, index]
        metrics[f"{label}_rmse_mg_dl"] = round(float(np.sqrt(np.mean(error**2))), 2)
        metrics[f"{label}_clinical_zone_accuracy_percent"] = round(
            float(np.mean(clinical_zone(predictions[:, index]) == clinical_zone(actual[:, index])) * 100),
            2,
        )
    return metrics


class HealthAnomalyDetector:
    """Isolation Forest over [HR, SpO2, systolic BP, diastolic BP]."""

    feature_names = ("heart_rate", "spo2", "systolic_bp", "diastolic_bp")

    def __init__(self, random_state: int = 7) -> None:
        self.model = IsolationForest(
            n_estimators=160,
            contamination=0.04,
            random_state=random_state,
        )
        self._normal_score_floor = -0.12
        self._fitted = False

    def fit(self, vital_vectors: np.ndarray) -> "HealthAnomalyDetector":
        vectors = np.asarray(vital_vectors, dtype=np.float32)
        if vectors.ndim != 2 or vectors.shape[1] != 4 or vectors.shape[0] < 10:
            raise ValueError("Expected at least 10 vital vectors with exactly 4 features")
        if not np.isfinite(vectors).all():
            raise ValueError("Vital vectors must contain only finite numbers")
        self.model.fit(vectors)
        healthy_scores = self.model.decision_function(vectors)
        self._normal_score_floor = float(np.percentile(healthy_scores, 4))
        self._fitted = True
        return self

    def predict_risk(self, vital_vector: Iterable[float]) -> dict[str, float | bool]:
        vector = np.asarray(list(vital_vector), dtype=np.float32).reshape(1, -1)
        if vector.shape[1] != 4 or not np.isfinite(vector).all():
            raise ValueError("Expected four finite vital values: HR, SpO2, systolic BP, diastolic BP")
        if not self._fitted:
            raise RuntimeError("Detector must be warmed up before inference")

        anomaly_score = float(self.model.decision_function(vector)[0])
        anomaly_risk = 100.0 * np.clip(
            (self._normal_score_floor - anomaly_score) / 0.28,
            0.0,
            1.0,
        )
        heart_rate, spo2, systolic, diastolic = vector[0]

        # Transparent safety guardrails ensure severe readings are not hidden
        # just because the multivariate model considers their combination common.
        critical_risk = 0.0
        if spo2 < 85:
            critical_risk = max(critical_risk, 100.0)
        elif spo2 < 92:
            critical_risk = max(critical_risk, 75.0 + (92.0 - spo2) * 3.0)
        if heart_rate < 40 or heart_rate > 150:
            critical_risk = max(critical_risk, 90.0)
        elif heart_rate < 50 or heart_rate > 120:
            critical_risk = max(critical_risk, 65.0)
        if systolic < 80 or systolic > 200 or diastolic < 45 or diastolic > 120:
            critical_risk = max(critical_risk, 90.0)
        elif systolic > 180 or diastolic > 110:
            critical_risk = max(critical_risk, 75.0)

        risk = float(np.clip(max(float(anomaly_risk), critical_risk), 0.0, 100.0))
        return {
            "risk_score": round(risk, 1),
            "is_anomaly": bool(risk >= 50.0),
            "anomaly_score": round(anomaly_score, 4),
        }


def make_synthetic_vitals(sample_count: int = 800, seed: int = 7) -> np.ndarray:
    """Create plausible baseline vitals for the demo detector's warm-up."""
    rng = np.random.default_rng(seed)
    heart_rate = rng.normal(74.0, 11.0, sample_count)
    spo2 = rng.normal(97.5, 1.0, sample_count)
    systolic = rng.normal(119.0, 13.0, sample_count)
    diastolic = rng.normal(77.0, 9.0, sample_count)
    return np.column_stack((heart_rate, spo2, systolic, diastolic)).astype(np.float32)


def warm_up_anomaly_detector(seed: int = 7) -> HealthAnomalyDetector:
    """Fit an Isolation Forest on synthetic baseline vitals."""
    return HealthAnomalyDetector(random_state=seed).fit(make_synthetic_vitals(seed=seed))
