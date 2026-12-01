import React, { useEffect, useMemo, useRef, useState } from 'react';
import { registerRootComponent } from 'expo';
import {
  ActivityIndicator,
  Alert,
  Modal,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

// Android emulator: 10.0.2.2 maps to the development machine's localhost.
// Change this value for a physical device or a hosted demo API.
const API_BASE_URL = 'http://172.16.221.56:8000';
const PROFILE_OPTIONS = ['Diabetes', 'Cardiac', 'Asthma'];
const INGESTION_MODES = [
  { value: 'wearable', label: 'Continuous Sensor Stream', detail: 'CGM / Smartwatch' },
  { value: 'manual', label: 'Manual Telemetry Logging', detail: 'Scheduled entries' },
];
const DISTRESS_LEVELS = [
  { value: null, label: 'None' },
  { value: 'mild', label: 'Mild' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'severe', label: 'Severe' },
];
const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: '01' },
  { id: 'entry', label: 'Manual entry', icon: '02' },
  { id: 'account', label: 'Account', icon: '03' },
];
const INITIAL_VITALS = {
  glucose: 112,
  heart_rate: 72,
  spo2: 98,
  systolic_bp: 118,
  diastolic_bp: 76,
};
const VITAL_FIELDS = [
  { name: 'glucose', label: 'Fasting glucose', unit: 'mg/dL' },
  { name: 'heart_rate', label: 'Heart rate', unit: 'bpm' },
  { name: 'spo2', label: 'Oxygen saturation', unit: '%' },
  { name: 'systolic_bp', label: 'Systolic BP', unit: 'mmHg' },
  { name: 'diastolic_bp', label: 'Diastolic BP', unit: 'mmHg' },
];

function getCurrentLocation() {
  return new Promise(resolve => {
    const geolocation = typeof navigator !== 'undefined' && navigator.geolocation;
    if (!geolocation) {
      resolve(null);
      return;
    }
    geolocation.getCurrentPosition(
      position => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  });
}

function ScreenHeading({ eyebrow, title, detail }) {
  return (
    <View style={styles.screenHeading}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.screenTitle}>{title}</Text>
      {detail ? <Text style={styles.screenDetail}>{detail}</Text> : null}
    </View>
  );
}

function Panel({ children, style }) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

function MetricCard({ label, value, unit, history, sensorMode, syncedAt }) {
  const peak = Math.max(...history, 1);
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricHeading}>
        <Text style={styles.metricLabel}>{label.toUpperCase()}</Text>
        <View style={[styles.metricDot, { backgroundColor: COLORS.cyan }]} />
      </View>
      <Text style={styles.metricValue}>
        {value}<Text style={styles.metricUnit}> {unit}</Text>
      </Text>
      <View style={styles.chart} accessibilityLabel={`${label} recent trend`}>
        {history.map((point, index) => (
          <View
            key={`${label}-${index}`}
            style={[
              styles.chartBar,
              { height: `${Math.max(12, (point / peak) * 100)}%` },
            ]}
          />
        ))}
      </View>
      <Text style={styles.trendCaption}>TREND / LAST 60 MIN</Text>
      {sensorMode ? (
        <View style={styles.sensorState}>
          <View style={styles.sensorDot} />
          <Text style={styles.sensorStateText}>BLE CONNECTED</Text>
        </View>
      ) : (
        <View style={styles.sensorState}>
          <View style={[styles.sensorDot, styles.manualDot]} />
          <Text style={[styles.sensorStateText, styles.manualStateText]}>MANUAL SOURCE</Text>
        </View>
      )}
      <Text style={styles.syncText}>SYNC / {syncedAt || 'DEMO FEED'}</Text>
    </View>
  );
}

function EntryRow({ entry }) {
  const data = entry.data || {};
  const isEmergency = entry.kind === 'emergency';
  const summary = isEmergency
    ? `SOS dispatch / risk ${Math.round(entry.risk_score || 0)}`
    : `Glucose ${data.glucose ?? '—'} / HR ${data.heart_rate ?? '—'} / SpO₂ ${data.spo2 ?? '—'}%`;
  return (
    <View style={styles.historyEntry}>
      <View style={[styles.historyMark, isEmergency && styles.historyMarkEmergency]} />
      <View style={styles.historyCopy}>
        <Text style={styles.historyTitle}>{isEmergency ? 'Emergency event' : 'Vitals analysis'}</Text>
        <Text style={styles.historyDetail}>{summary}</Text>
        <Text style={styles.historyDetail}>
          {data.mental_health_distress ? `Distress: ${data.mental_health_distress} / ` : ''}
          {entry.patient_record_id || 'Record ID unavailable'}
        </Text>
      </View>
      <Text style={styles.historyDate}>
        {entry.created_at ? new Date(entry.created_at).toLocaleString() : ''}
      </Text>
    </View>
  );
}

function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [profile, setProfile] = useState('Diabetes');
  const [ingestionMode, setIngestionMode] = useState('manual');
  const [patientRecordId, setPatientRecordId] = useState('SOMA-DEMO-001');
  const [relativePhoneNumber, setRelativePhoneNumber] = useState('');
  const [hospitalPhoneNumber, setHospitalPhoneNumber] = useState('');
  const [vitals, setVitals] = useState(INITIAL_VITALS);
  const [vitalTrend, setVitalTrend] = useState([70, 76, 72, 80, 74, 78, 72, 82]);
  const [risk, setRisk] = useState(12);
  const [form, setForm] = useState({
    glucose: '',
    heart_rate: '',
    spo2: '',
    systolic_bp: '',
    diastolic_bp: '',
  });
  const [mentalDistress, setMentalDistress] = useState(null);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState('');
  const [pairingVisible, setPairingVisible] = useState(false);
  const [pairingStatus, setPairingStatus] = useState('idle');
  const [linkedDevice, setLinkedDevice] = useState('');
  const timerRef = useRef(null);
  const riskState = useMemo(() => {
    if (risk >= 85) return { label: 'HIGH RISK', color: COLORS.red };
    if (risk >= 50) return { label: 'ELEVATED', color: COLORS.amber };
    return { label: 'STABLE', color: COLORS.green };
  }, [risk]);

  useEffect(() => {
    const interval = setInterval(() => {
      setVitalTrend(previous => [...previous.slice(-7), 66 + Math.round(Math.random() * 24)]);
      if (ingestionMode === 'wearable') {
        setLastSyncedAt(new Date().toLocaleTimeString());
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [ingestionMode]);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
  }, []);

  useEffect(() => {
    if (pairingStatus !== 'scanning') return undefined;
    const timeout = setTimeout(() => setPairingStatus('available'), 1800);
    return () => clearTimeout(timeout);
  }, [pairingStatus]);

  useEffect(() => {
    loadHistory(false);
  }, []);

  const updateForm = (field, value) => {
    setForm(previous => ({ ...previous, [field]: value }));
  };

  async function requestJson(path, body) {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || `Request failed (${response.status})`);
    return result;
  }

  async function loadHistory(showError = true) {
    setHistoryLoading(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/history?user_id=demo-user&limit=50`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || `Request failed (${response.status})`);
      setHistoryEntries(result.entries || []);
    } catch (error) {
      if (showError) {
        Alert.alert('History unavailable', `${error.message}\nCheck API at ${API_BASE_URL}.`);
      }
    } finally {
      setHistoryLoading(false);
    }
  }

  function openPairing() {
    setPairingStatus('scanning');
    setPairingVisible(true);
  }

  function linkDevice(deviceName) {
    setLinkedDevice(deviceName);
    setPairingStatus('linked');
    setIngestionMode('wearable');
    setLastSyncedAt(new Date().toLocaleTimeString());
  }

  async function submitLog() {
    const next = { ...vitals };
    for (const field of VITAL_FIELDS) {
      if (form[field.name].trim()) next[field.name] = Number(form[field.name]);
    }
    if (VITAL_FIELDS.some(field => !Number.isFinite(next[field.name]))) {
      Alert.alert('Check entries', 'Enter valid numbers for each vital.');
      return;
    }

    setBusy(true);
    try {
      const response = await requestJson('/api/v1/telemetry/ingest', {
        user_id: 'demo-user',
        patient_record_id: patientRecordId.trim() || null,
        profile,
        ...next,
        glucose_history: [vitals.glucose],
        mental_health_distress: mentalDistress,
      });
      setVitals(next);
      setRisk(response.risk.risk_score);
      setForm({
        glucose: '',
        heart_rate: '',
        spo2: '',
        systolic_bp: '',
        diastolic_bp: '',
      });
      setLastSyncedAt(new Date().toLocaleTimeString());
      await loadHistory(false);
      setActiveTab('dashboard');
      const forecast = response.glucose_forecast_mg_dl;
      Alert.alert(
        'Analysis saved',
        forecast
          ? `30-minute glucose estimate: ${forecast['30_min']} mg/dL\n60-minute estimate: ${forecast['60_min']} mg/dL`
          : 'Your readings and distress log were saved.',
      );
    } catch (error) {
      const errorText = typeof error === 'string' ? error : (error?.message || JSON.stringify(error));
      Alert.alert('Could not save analysis', `${errorText}\nCheck API at ${API_BASE_URL}.`);
    } finally {
      setBusy(false);
    }
  }

  function cancelCountdown() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setCountdown(null);
  }

  function startCountdown() {
    if (countdown !== null || busy) return;
    setCountdown(5);
    let seconds = 5;
    timerRef.current = setInterval(() => {
      seconds -= 1;
      if (seconds <= 0) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        setCountdown(null);
        sendEmergency();
      } else {
        setCountdown(seconds);
      }
    }, 1000);
  }

  async function sendEmergency() {
    setBusy(true);
    try {
      const location = await getCurrentLocation();
      const previousVitals = historyEntries
        .filter(entry => entry.kind === 'telemetry' && entry.data)
        .slice(0, 4)
        .reverse()
        .map(entry => ({
          timestamp: entry.created_at,
          glucose: entry.data.glucose,
          heart_rate: entry.data.heart_rate,
          spo2: entry.data.spo2,
          systolic_bp: entry.data.systolic_bp,
          diastolic_bp: entry.data.diastolic_bp,
        }))
        .filter(snapshot => Number.isFinite(snapshot.heart_rate));
      const currentSnapshot = {
        timestamp: new Date().toISOString(),
        ...vitals,
      };
      const response = await requestJson('/api/v1/emergency/dispatch', {
        user_id: 'demo-user',
        patient_record_id: patientRecordId.trim() || null,
        name: 'SOMA user',
        relative_phone_number: relativePhoneNumber.trim() || null,
        hospital_dispatch_phone_number: hospitalPhoneNumber.trim() || null,
        risk_score: risk,
        manual_trigger: true,
        mental_health_distress: mentalDistress,
        vital_history: [...previousVitals, currentSnapshot].slice(-5),
        message: 'SOS emergency assistance requested from the SOMA app.',
        ...(location || {}),
      });
      await loadHistory(false);
      const statuses = (response.notifications || [])
        .filter(item => item.recipient)
        .map(item => `${item.recipient}: ${item.status}`)
        .join('\n');
      Alert.alert(
        'SOS dispatch accepted',
        `${response.demo_mode ? 'Demo mode: gateway actions were simulated or skipped.' : 'Notification dispatch completed.'}\n${statuses || ''}${location ? '\nGPS location included.' : '\nGPS unavailable; dispatch sent without coordinates.'}`,
      );
    } catch (error) {
      Alert.alert('SOS dispatch failed', `${error.message}\nCheck API at ${API_BASE_URL}.`);
    } finally {
      setBusy(false);
    }
  }

  function renderDashboard() {
    return (
      <ScrollView contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
        <ScreenHeading
          eyebrow="PATIENT MONITORING / SOMA"
          title="Clinical overview"
          detail={`${profile.toUpperCase()} CARE PATHWAY  /  RECORD ${patientRecordId || 'NOT SET'}`}
        />

        <Panel style={styles.riskPanel}>
          <View style={styles.riskHeader}>
            <View>
              <Text style={styles.eyebrow}>UNIFIED RISK SCORE</Text>
              <Text style={styles.riskSubhead}>AI-assisted signal / not a diagnosis</Text>
            </View>
            <View style={[styles.statusTag, { borderColor: riskState.color }]}>
              <View style={[styles.statusDot, { backgroundColor: riskState.color }]} />
              <Text style={[styles.statusText, { color: riskState.color }]}>{riskState.label}</Text>
            </View>
          </View>
          <Text style={[styles.riskScore, { color: riskState.color }]}>{Math.round(risk)}<Text style={styles.riskScale}> / 100</Text></Text>
          <View style={styles.riskTrack}>
            <View style={[styles.riskTrackValue, { width: `${Math.min(100, Math.max(0, risk))}%`, backgroundColor: riskState.color }]} />
          </View>
          <Text style={styles.smallNote}>Risk correlation includes the latest logged distress flag.</Text>
        </Panel>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>CORE VITALS</Text>
          <Text style={styles.sectionMeta}>LOCAL DEMO STREAM</Text>
        </View>
        <View style={styles.metricsGrid}>
          <MetricCard label="Glucose" value={vitals.glucose} unit="mg/dL" history={[82, 88, 78, 92, 84, 97, 89, 94]} sensorMode={ingestionMode === 'wearable'} syncedAt={lastSyncedAt} />
          <MetricCard label="Heart rate" value={vitals.heart_rate} unit="bpm" history={vitalTrend} sensorMode={ingestionMode === 'wearable'} syncedAt={lastSyncedAt} />
          <MetricCard label="Oxygen" value={vitals.spo2} unit="%" history={[94, 96, 95, 98, 97, 96, 99, 98]} sensorMode={ingestionMode === 'wearable'} syncedAt={lastSyncedAt} />
          <MetricCard label="Blood pressure" value={`${vitals.systolic_bp}/${vitals.diastolic_bp}`} unit="mmHg" history={[72, 75, 70, 82, 77, 79, 74, 81]} sensorMode={ingestionMode === 'wearable'} syncedAt={lastSyncedAt} />
        </View>

        {ingestionMode === 'wearable' ? (
          <Panel style={styles.feedPanel}>
            <View style={styles.feedHeader}>
              <View style={styles.feedSignal}><View style={styles.sensorDot} /><Text style={styles.feedSignalText}>SENSOR LINK ACTIVE</Text></View>
              <Text style={styles.feedTime}>{lastSyncedAt ? `SYNC ${lastSyncedAt}` : 'SYNC INITIALIZING'}</Text>
            </View>
            <Text style={styles.feedNote}>Display indicators simulate CGM / smartwatch streaming for this demo. No physical BLE adapter is connected.</Text>
          </Panel>
        ) : (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setActiveTab('entry')}
            style={styles.manualBanner}
            accessibilityRole="button"
          >
            <View style={styles.manualBannerCopy}>
              <Text style={styles.manualBannerTitle}>SCHEDULED MANUAL LOG DUE</Text>
              <Text style={styles.manualBannerDetail}>Open entry form to submit vitals and distress status.</Text>
            </View>
            <Text style={styles.bannerArrow}>→</Text>
          </TouchableOpacity>
        )}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>PREVIOUS ENTRIES</Text>
          <TouchableOpacity onPress={() => setHistoryExpanded(value => !value)} accessibilityRole="button">
            <Text style={styles.sectionAction}>{historyExpanded ? 'COLLAPSE −' : 'VIEW ALL +'}</Text>
          </TouchableOpacity>
        </View>
        <Panel>
          {historyLoading ? <ActivityIndicator color={COLORS.cyan} /> : null}
          {!historyLoading && historyEntries.length === 0 ? (
            <Text style={styles.emptyHistory}>No saved readings or emergency logs yet.</Text>
          ) : null}
          {(historyExpanded ? historyEntries : historyEntries.slice(0, 3)).map(entry => (
            <EntryRow key={entry.id} entry={entry} />
          ))}
          {historyExpanded ? (
            <TouchableOpacity onPress={() => loadHistory()} style={styles.refreshButton}>
              <Text style={styles.refreshText}>REFRESH HISTORY</Text>
            </TouchableOpacity>
          ) : null}
        </Panel>
        <Text style={styles.disclaimer}>For emergencies, contact local emergency services. SOMA is an academic demo and is not a medical device.</Text>
      </ScrollView>
    );
  }

  function renderManualEntry() {
    return (
      <ScrollView contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
        <ScreenHeading
          eyebrow="DATA CAPTURE / MANUAL"
          title="Manual entry"
          detail="Record physical vitals and psychological distress in one submission."
        />
        <Panel>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle}>VITALS INPUT</Text>
            <Text style={styles.panelIndex}>01 / 02</Text>
          </View>
          <View style={styles.formGrid}>
            {VITAL_FIELDS.map(field => (
              <View style={styles.inputWrap} key={field.name}>
                <Text style={styles.inputLabel}>{field.label.toUpperCase()} / {field.unit}</Text>
                <TextInput
                  value={form[field.name]}
                  onChangeText={value => updateForm(field.name, value)}
                  placeholder={`${vitals[field.name]}`}
                  placeholderTextColor={COLORS.muted}
                  keyboardType="decimal-pad"
                  style={styles.input}
                  accessibilityLabel={`${field.label} in ${field.unit}`}
                />
              </View>
            ))}
          </View>
          <Text style={styles.smallNote}>Blank fields retain the most recent value shown in the placeholder.</Text>
        </Panel>
        <Panel>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle}>PSYCHOLOGICAL / MENTAL HEALTH DISTRESS</Text>
            <Text style={styles.panelIndex}>02 / 02</Text>
          </View>
          <Text style={styles.formHint}>Record anxiety, panic, or stress alongside physical readings.</Text>
          <View style={styles.choiceGrid}>
            {DISTRESS_LEVELS.map(level => {
              const selected = mentalDistress === level.value;
              return (
                <TouchableOpacity
                  key={level.label}
                  onPress={() => setMentalDistress(level.value)}
                  style={[styles.choiceButton, selected && styles.choiceSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{level.label.toUpperCase()}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.distressHint}>
            Selected flag: {mentalDistress ? mentalDistress.toUpperCase() : 'NONE'}
          </Text>
        </Panel>
        <TouchableOpacity
          onPress={submitLog}
          disabled={busy}
          style={[styles.primaryButton, busy && styles.disabledButton]}
          accessibilityRole="button"
        >
          {busy ? <ActivityIndicator color={COLORS.background} /> : <Text style={styles.primaryButtonText}>SAVE ANALYSIS / SUBMIT</Text>}
        </TouchableOpacity>
      </ScrollView>
    );
  }

  function renderAccount() {
    return (
      <ScrollView contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
        <ScreenHeading
          eyebrow="CONFIGURATION / PATIENT"
          title="Account & profile"
          detail="Manage care pathway, emergency routing, and preferred data source."
        />
        <Panel>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle}>PATIENT RECORD</Text>
            <Text style={styles.panelIndex}>01</Text>
          </View>
          <Text style={styles.inputLabel}>PATIENT RECORD / ID</Text>
          <TextInput
            value={patientRecordId}
            onChangeText={setPatientRecordId}
            placeholder="SOMA-DEMO-001"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            accessibilityLabel="Patient record ID"
          />
          <Text style={[styles.inputLabel, styles.spacedLabel]}>PRIMARY CONDITION</Text>
          <View style={styles.choiceGrid}>
            {PROFILE_OPTIONS.map(option => {
              const selected = profile === option;
              return (
                <TouchableOpacity
                  key={option}
                  onPress={() => setProfile(option)}
                  style={[styles.choiceButton, selected && styles.choiceSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{option.toUpperCase()}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Panel>

        <Panel>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle}>EMERGENCY ROUTING</Text>
            <Text style={styles.panelIndex}>02</Text>
          </View>
          <Text style={styles.formHint}>When SOS dispatch is confirmed, the API notifies configured recipients.</Text>
          <Text style={styles.inputLabel}>CAREGIVER / RELATIVE PHONE</Text>
          <TextInput
            value={relativePhoneNumber}
            onChangeText={setRelativePhoneNumber}
            placeholder="+1 555 010 1234"
            placeholderTextColor={COLORS.muted}
            keyboardType="phone-pad"
            style={styles.input}
            accessibilityLabel="Relative emergency phone number"
          />
          <Text style={[styles.inputLabel, styles.spacedLabel]}>HOSPITAL / AMBULANCE DESK</Text>
          <TextInput
            value={hospitalPhoneNumber}
            onChangeText={setHospitalPhoneNumber}
            placeholder="+1 555 010 5678"
            placeholderTextColor={COLORS.muted}
            keyboardType="phone-pad"
            style={styles.input}
            accessibilityLabel="Hospital dispatch phone number"
          />
        </Panel>

        <Panel>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle}>DATA INGESTION PREFERENCE</Text>
            <Text style={styles.panelIndex}>03</Text>
          </View>
          <Text style={styles.formHint}>Choose how readings are collected for the dashboard and risk analysis.</Text>
          {INGESTION_MODES.map(mode => {
            const selected = ingestionMode === mode.value;
            return (
              <TouchableOpacity
                key={mode.value}
                onPress={() => {
                  if (mode.value === 'wearable') {
                    openPairing();
                  } else {
                    setIngestionMode(mode.value);
                  }
                }}
                style={[styles.modeOption, selected && styles.modeOptionSelected]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <View style={[styles.radioOuter, selected && styles.radioOuterSelected]}>
                  {selected ? <View style={styles.radioInner} /> : null}
                </View>
                <View style={styles.modeCopy}>
                  <Text style={styles.modeTitle}>{mode.label}</Text>
                  <Text style={styles.modeDetail}>{mode.detail}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
          <Text style={styles.feedNote}>Sensor mode indicators use simulated demo data; hardware APIs are not connected in this build.</Text>
          {linkedDevice ? <Text style={styles.linkedDevice}>LINKED DEVICE / {linkedDevice}</Text> : null}
        </Panel>
      </ScrollView>
    );
  }

  const activeScreen = activeTab === 'entry'
    ? renderManualEntry()
    : activeTab === 'account'
      ? renderAccount()
      : renderDashboard();

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.background} />
      <View style={styles.appShell}>
        <View style={styles.topBar}>
          <View style={styles.brandLockup}>
            <View style={styles.brandMark}><Text style={styles.brandMarkText}>S</Text></View>
            <View>
              <Text style={styles.brand}>SOMA<Text style={styles.brandAccent}> / </Text>HEALTH</Text>
              <Text style={styles.brandCaption}>SMART ONLINE MEDICAL ASSISTANCE</Text>
            </View>
          </View>
          <View style={styles.topStatus}>
            <View style={styles.topStatusDot} />
            <Text style={styles.topStatusText}>DEMO</Text>
          </View>
        </View>

        <View style={styles.contentFrame}>{activeScreen}</View>

        <View style={styles.bottomControls}>
          <TouchableOpacity
            onPress={startCountdown}
            disabled={busy || countdown !== null}
            style={[styles.sosAction, (busy || countdown !== null) && styles.disabledButton]}
            accessibilityRole="button"
            accessibilityLabel="Start SOS emergency dispatch countdown"
          >
            <View style={styles.sosMark}><Text style={styles.sosMarkText}>SOS</Text></View>
            <View style={styles.sosCopy}>
              <Text style={styles.sosTitle}>EMERGENCY DISPATCH</Text>
              <Text style={styles.sosSubtitle}>5-second cancellable confirmation</Text>
            </View>
            {busy ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.sosArrow}>→</Text>}
          </TouchableOpacity>

          <View style={styles.tabBar}>
            {TABS.map(tab => {
              const selected = activeTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  onPress={() => setActiveTab(tab.id)}
                  style={[styles.tabButton, selected && styles.tabButtonSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.tabIndex, selected && styles.tabIndexSelected]}>{tab.icon}</Text>
                  <Text style={[styles.tabLabel, selected && styles.tabLabelSelected]}>{tab.label.toUpperCase()}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>

      <Modal transparent visible={countdown !== null} animationType="fade" onRequestClose={cancelCountdown}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.eyebrow}>ACTION REQUIRED / SOS</Text>
            <Text style={styles.modalTitle}>Emergency dispatch</Text>
            <Text style={styles.modalMessage}>Alerting configured relative and hospital contacts in</Text>
            <Text style={styles.countdown}>{countdown}</Text>
            <Text style={styles.modalMessage}>
              {relativePhoneNumber || 'Relative not configured'} / {hospitalPhoneNumber || 'Hospital not configured'}
            </Text>
            <TouchableOpacity onPress={cancelCountdown} style={styles.cancelButton} accessibilityRole="button">
              <Text style={styles.cancelText}>CANCEL DISPATCH</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal transparent visible={pairingVisible} animationType="fade" onRequestClose={() => setPairingVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.pairingCard}>
            <Text style={styles.eyebrow}>DEVICE CONFIGURATION / BLE</Text>
            <Text style={styles.modalTitle}>Link wearable device</Text>
            {pairingStatus === 'scanning' ? (
              <View style={styles.scanState}>
                <ActivityIndicator color={COLORS.cyan} />
                <Text style={styles.modalMessage}>Scanning for nearby CGM and smartwatch devices…</Text>
              </View>
            ) : null}
            {pairingStatus === 'available' ? (
              <View style={styles.deviceList}>
                <Text style={styles.modalMessage}>Nearby demo devices</Text>
                {['Dexcom G7 CGM', 'Apple Watch Ultra'].map(device => (
                  <TouchableOpacity
                    key={device}
                    onPress={() => linkDevice(device)}
                    style={styles.deviceOption}
                    accessibilityRole="button"
                  >
                    <View>
                      <Text style={styles.deviceName}>{device}</Text>
                      <Text style={styles.modeDetail}>BLE DEVICE / AVAILABLE</Text>
                    </View>
                    <Text style={styles.deviceLink}>LINK +</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
            {pairingStatus === 'linked' ? (
              <View style={styles.linkSuccess}>
                <View style={styles.successMark}><Text style={styles.successMarkText}>OK</Text></View>
                <Text style={styles.successTitle}>Device Linked Successfully</Text>
                <Text style={styles.successDetail}>BLE Stream Active / {linkedDevice}</Text>
                <TouchableOpacity onPress={() => setPairingVisible(false)} style={styles.primaryButton}>
                  <Text style={styles.primaryButtonText}>CONTINUE TO DASHBOARD</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {pairingStatus !== 'linked' ? (
              <TouchableOpacity
                onPress={() => setPairingVisible(false)}
                style={styles.cancelButton}
                accessibilityRole="button"
              >
                <Text style={styles.cancelText}>CANCEL</Text>
              </TouchableOpacity>
            ) : null}
            <Text style={styles.feedNote}>Pairing is simulated for this presentation; no physical BLE connection is created.</Text>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const COLORS = {
  background: '#F8FAFC',
  panel: '#FFFFFF',
  panelRaised: '#F1F5F9',
  border: '#CBD5E1',
  cyan: '#0284C7',
  green: '#059669',
  red: '#DC2626',
  amber: '#B45309',
  white: '#FFFFFF',
  text: '#0F172A',
  secondary: '#334155',
  muted: '#64748B',
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  appShell: { flex: 1, backgroundColor: COLORS.background },
  topBar: { minHeight: 62, paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: COLORS.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandLockup: { flexDirection: 'row', alignItems: 'center' },
  brandMark: { width: 32, height: 32, borderWidth: 1, borderColor: COLORS.cyan, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  brandMarkText: { color: COLORS.cyan, fontSize: 16, fontWeight: '900' },
  brand: { color: COLORS.text, fontSize: 13, fontWeight: '900', letterSpacing: 1 },
  brandAccent: { color: COLORS.cyan },
  brandCaption: { color: COLORS.muted, fontSize: 7, fontWeight: '700', letterSpacing: 0.8, marginTop: 3 },
  topStatus: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 8, paddingVertical: 5 },
  topStatusDot: { width: 6, height: 6, backgroundColor: COLORS.green, marginRight: 6 },
  topStatusText: { color: COLORS.secondary, fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  contentFrame: { flex: 1 },
  screenContent: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16, maxWidth: 780, width: '100%', alignSelf: 'center' },
  screenHeading: { marginBottom: 18 },
  eyebrow: { color: COLORS.cyan, fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  screenTitle: { color: COLORS.text, fontSize: 25, lineHeight: 30, fontWeight: '800', marginTop: 5 },
  screenDetail: { color: COLORS.muted, fontSize: 10, lineHeight: 16, marginTop: 5 },
  panel: { backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.border, padding: 14, marginBottom: 12 },
  riskPanel: { borderTopWidth: 2, borderTopColor: COLORS.cyan },
  riskHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  riskSubhead: { color: COLORS.muted, fontSize: 9, marginTop: 4 },
  statusTag: { borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 7, paddingVertical: 5 },
  statusDot: { width: 6, height: 6, marginRight: 5 },
  statusText: { fontSize: 8, fontWeight: '900', letterSpacing: 0.6 },
  riskScore: { fontSize: 40, lineHeight: 46, fontWeight: '900', marginTop: 7 },
  riskScale: { color: COLORS.muted, fontSize: 12, fontWeight: '600' },
  riskTrack: { height: 4, backgroundColor: COLORS.background, marginTop: 4 },
  riskTrackValue: { height: 4 },
  smallNote: { color: COLORS.muted, fontSize: 8, lineHeight: 13, marginTop: 9 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 7, marginBottom: 9 },
  sectionTitle: { color: COLORS.secondary, fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  sectionMeta: { color: COLORS.muted, fontSize: 7, fontWeight: '700', letterSpacing: 0.7 },
  sectionAction: { color: COLORS.cyan, fontSize: 8, fontWeight: '900', letterSpacing: 0.7 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  metricCard: { width: '48.5%', backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.border, padding: 11, marginBottom: 9 },
  metricHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metricLabel: { color: COLORS.muted, fontSize: 8, fontWeight: '800', letterSpacing: 0.7 },
  metricDot: { width: 5, height: 5, backgroundColor: COLORS.cyan },
  metricValue: { color: COLORS.text, fontSize: 20, fontWeight: '900', marginTop: 7 },
  metricUnit: { color: COLORS.muted, fontSize: 8, fontWeight: '600' },
  chart: { height: 27, flexDirection: 'row', alignItems: 'flex-end', marginTop: 8 },
  chartBar: { flex: 1, minHeight: 3, backgroundColor: COLORS.cyan, marginRight: 3, opacity: 0.72 },
  trendCaption: { color: COLORS.muted, fontSize: 6, letterSpacing: 0.8, marginTop: 6 },
  sensorState: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  sensorDot: { width: 5, height: 5, backgroundColor: COLORS.green, marginRight: 5 },
  sensorStateText: { color: COLORS.green, fontSize: 7, fontWeight: '900', letterSpacing: 0.5 },
  manualDot: { backgroundColor: COLORS.amber },
  manualStateText: { color: COLORS.amber },
  syncText: { color: COLORS.muted, fontSize: 6, marginTop: 4, letterSpacing: 0.5 },
  feedPanel: { paddingVertical: 11 },
  feedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  feedSignal: { flexDirection: 'row', alignItems: 'center' },
  feedSignalText: { color: COLORS.green, fontSize: 8, fontWeight: '900', letterSpacing: 0.7 },
  feedTime: { color: COLORS.muted, fontSize: 7, letterSpacing: 0.4 },
  feedNote: { color: COLORS.muted, fontSize: 8, lineHeight: 12, marginTop: 8 },
  manualBanner: { backgroundColor: COLORS.panel, borderWidth: 1, borderLeftWidth: 3, borderColor: COLORS.amber, padding: 12, marginBottom: 13, flexDirection: 'row', alignItems: 'center' },
  manualBannerCopy: { flex: 1 },
  manualBannerTitle: { color: COLORS.amber, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  manualBannerDetail: { color: COLORS.secondary, fontSize: 8, marginTop: 5 },
  bannerArrow: { color: COLORS.amber, fontSize: 20, marginLeft: 10 },
  emptyHistory: { color: COLORS.muted, fontSize: 9, paddingVertical: 8 },
  historyEntry: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  historyMark: { width: 6, height: 6, backgroundColor: COLORS.cyan, marginTop: 4, marginRight: 9 },
  historyMarkEmergency: { backgroundColor: COLORS.red },
  historyCopy: { flex: 1 },
  historyTitle: { color: COLORS.text, fontSize: 9, fontWeight: '800' },
  historyDetail: { color: COLORS.muted, fontSize: 7, marginTop: 3 },
  historyDate: { color: COLORS.muted, fontSize: 7, marginLeft: 6 },
  refreshButton: { paddingTop: 11 },
  refreshText: { color: COLORS.cyan, fontSize: 8, fontWeight: '800', letterSpacing: 0.6 },
  disclaimer: { color: COLORS.muted, fontSize: 7, lineHeight: 12, marginTop: 2, marginBottom: 6 },
  panelHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 11 },
  panelTitle: { flex: 1, color: COLORS.text, fontSize: 9, fontWeight: '900', letterSpacing: 0.7 },
  panelIndex: { color: COLORS.cyan, fontSize: 8, fontWeight: '900', marginLeft: 8 },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  inputWrap: { width: '48.5%', marginBottom: 10 },
  inputLabel: { color: COLORS.muted, fontSize: 7, fontWeight: '800', letterSpacing: 0.45, marginBottom: 6 },
  input: { minHeight: 42, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.background, paddingHorizontal: 10, color: COLORS.text, fontSize: 12 },
  formHint: { color: COLORS.muted, fontSize: 8, lineHeight: 13, marginBottom: 11 },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  choiceButton: { borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 11, paddingVertical: 9, marginRight: 7, marginBottom: 7, minWidth: 62, alignItems: 'center' },
  choiceSelected: { borderColor: COLORS.cyan, backgroundColor: '#E0F2FE' },
  choiceText: { color: COLORS.secondary, fontSize: 8, fontWeight: '800', letterSpacing: 0.4 },
  choiceTextSelected: { color: COLORS.cyan },
  distressHint: { color: COLORS.muted, fontSize: 8, marginTop: 5 },
  primaryButton: { minHeight: 47, backgroundColor: COLORS.cyan, alignItems: 'center', justifyContent: 'center', marginTop: 2, marginBottom: 14 },
  primaryButtonText: { color: COLORS.background, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  disabledButton: { opacity: 0.58 },
  spacedLabel: { marginTop: 13 },
  modeOption: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.border, padding: 11, marginBottom: 8 },
  modeOptionSelected: { borderColor: COLORS.cyan, backgroundColor: '#F0F9FF' },
  radioOuter: { width: 14, height: 14, borderWidth: 1, borderColor: COLORS.muted, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  radioOuterSelected: { borderColor: COLORS.cyan },
  radioInner: { width: 6, height: 6, backgroundColor: COLORS.cyan },
  modeCopy: { flex: 1 },
  modeTitle: { color: COLORS.text, fontSize: 9, fontWeight: '800' },
  modeDetail: { color: COLORS.muted, fontSize: 8, marginTop: 4 },
  bottomControls: { backgroundColor: COLORS.background, borderTopWidth: 1, borderTopColor: COLORS.border, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 5 },
  sosAction: { minHeight: 52, backgroundColor: COLORS.red, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, marginBottom: 7 },
  sosMark: { width: 31, height: 31, borderWidth: 1, borderColor: '#FCA5A5', alignItems: 'center', justifyContent: 'center', marginRight: 9 },
  sosMarkText: { color: COLORS.white, fontSize: 9, fontWeight: '900' },
  sosCopy: { flex: 1 },
  sosTitle: { color: COLORS.white, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  sosSubtitle: { color: '#FECACA', fontSize: 7, marginTop: 4 },
  sosArrow: { color: COLORS.white, fontSize: 19, marginHorizontal: 5 },
  tabBar: { flexDirection: 'row', borderWidth: 1, borderColor: COLORS.border },
  tabButton: { flex: 1, minHeight: 43, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: COLORS.border },
  tabButtonSelected: { backgroundColor: COLORS.panelRaised, borderTopWidth: 2, borderTopColor: COLORS.cyan },
  tabIndex: { color: COLORS.muted, fontSize: 6, fontWeight: '800' },
  tabIndexSelected: { color: COLORS.cyan },
  tabLabel: { color: COLORS.muted, fontSize: 7, fontWeight: '800', letterSpacing: 0.3, marginTop: 3 },
  tabLabelSelected: { color: COLORS.text },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.58)', alignItems: 'center', justifyContent: 'center', padding: 22 },
  modalCard: { width: '100%', maxWidth: 360, backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.red, padding: 22, alignItems: 'center', borderRadius: 4 },
  modalTitle: { color: COLORS.text, fontSize: 20, fontWeight: '900', marginTop: 8 },
  modalMessage: { color: COLORS.secondary, fontSize: 9, textAlign: 'center', lineHeight: 15, marginTop: 12 },
  countdown: { color: COLORS.red, fontSize: 54, fontWeight: '900', marginTop: 3 },
  cancelButton: { width: '100%', minHeight: 45, backgroundColor: COLORS.background, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center', marginTop: 21, borderRadius: 4 },
  cancelText: { color: COLORS.text, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  pairingCard: { width: '100%', maxWidth: 390, backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.border, padding: 20, borderRadius: 4 },
  scanState: { alignItems: 'center', paddingVertical: 26 },
  deviceList: { marginTop: 14 },
  deviceOption: { minHeight: 58, borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 11, marginTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  deviceName: { color: COLORS.text, fontSize: 10, fontWeight: '800' },
  deviceLink: { color: COLORS.cyan, fontSize: 8, fontWeight: '900' },
  linkSuccess: { alignItems: 'center', paddingVertical: 18 },
  successMark: { width: 40, height: 40, borderWidth: 1, borderColor: COLORS.green, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  successMarkText: { color: COLORS.green, fontSize: 10, fontWeight: '900' },
  successTitle: { color: COLORS.green, fontSize: 14, fontWeight: '900' },
  successDetail: { color: COLORS.secondary, fontSize: 8, marginTop: 6, marginBottom: 18 },
  linkedDevice: { color: COLORS.green, fontSize: 7, fontWeight: '800', marginTop: 8 },
});

export default App;

registerRootComponent(App);
