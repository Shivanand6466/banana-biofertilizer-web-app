/*
  BANANA WASTE BIO-REACTOR - ESP32 CONTROLLER WITH BLYNK
  ------------------------------------------------------
  Two relay channels:
    Channel 1 (Relay 1, GPIO 17): Valve 1 + Pump A  -> dilution water
    Channel 2 (Relay 2, GPIO 18): Valve 2 + Pump B  -> delivery to drip line

  The concentrate is added by hand. The ESP32 dilutes with water until the TDS
  reaches the target, holds the batch if pH is unsafe, then runs the delivery
  channel. Control keeps working if Wi-Fi or Blynk is down.

  REQUIRED LIBRARIES (Arduino IDE > Tools > Manage Libraries):
    - Blynk (by Volodymyr Shymanskyy)
    - OneWire
    - DallasTemperature

  RUN_MODE (set below):
    0 = normal operation
    1 = calibration (prints raw sensor values every second, relays off)
    2 = relay test (clicks each relay in turn, run with NO loads connected first)

  NOT TESTED ON REAL HARDWARE. All values marked "placeholder" must be set from
  your own trials. Never share the auth token publicly.
*/

// ---------- CREDENTIALS (fill in, from the Blynk console and your Wi-Fi) ----------
#define BLYNK_TEMPLATE_ID   "TMPL3gUvER2-t"
#define BLYNK_TEMPLATE_NAME "BananaBioReactor"
#define BLYNK_AUTH_TOKEN    "QvRcsPWVUUYFZVd14zp_uJoxcCnrxRqy"
const char WIFI_SSID[] = "Name";
const char WIFI_PASS[] = "lkjhgfdsa";

#define RUN_MODE 0

#include <WiFi.h>
#include <BlynkSimpleEsp32.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ---------- PINS ----------
const int PH_PIN         = 34;
const int TDS_PIN        = 35;
const int ONE_WIRE_PIN   = 4;
const int RELAY_WATER    = 17;   // Relay 1: Valve 1 + Pump A
const int RELAY_DELIVERY = 18;   // Relay 2: Valve 2 + Pump B
const bool RELAY_ACTIVE_LOW = true;   // flip if your relays click the wrong way

// ---------- TARGETS (placeholders - set from trials) ----------
const float PH_MIN         = 6.0;
const float PH_MAX         = 7.0;
const float TDS_TARGET     = 900.0;
const float TDS_HYSTERESIS = 30.0;
const float TDS_MIN_VALID  = 200.0;   // below this the tank is treated as empty

// ---------- CALIBRATION (placeholders - see calibration steps) ----------
// pH = PH_SLOPE * voltage + PH_INTERCEPT  (voltage is read AFTER the 10k/10k divider)
float PH_SLOPE     = -5.70;
float PH_INTERCEPT = 21.34;
// TDS correction factor: known_ppm / measured_ppm, measured with the same solution
float TDS_K        = 1.00;
const float VREF = 3.3;
const int   ADC_RESOLUTION = 4095;

// ---------- TIMING ----------
const unsigned long SENSOR_INTERVAL_MS   = 3000;
const unsigned long WATER_PULSE_MS       = 4000;
const unsigned long SETTLE_MS            = 8000;
const unsigned long PUMP_RUN_MS          = 10000;
const unsigned long ALERT_RECHECK_MS     = 15000;
const unsigned long CLOUD_INTERVAL_MS    = 120000UL;  // sensor values to Blynk (free plan: keep >= 60 s)
const unsigned long BLYNK_RETRY_MS       = 15000UL;
const unsigned long MANUAL_RUN_MAX_MS    = 15000UL;   // one manual run is capped
const unsigned long MANUAL_IDLE_TIMEOUT_MS = 120000UL;// manual mode returns to Auto
const int MAX_WATER_PULSES = 15;

// ---------- STATE ----------
// Numbers match Blynk datastream V3: 0 Waiting, 1 Monitor, 2 Diluting, 3 Settling, 4 Pumping, 5 Alert
enum SystemState { STATE_WAITING = 0, STATE_MONITOR, STATE_DILUTING, STATE_SETTLING, STATE_PUMPING, STATE_ALERT };
uint32_t readingCounter = 0;
SystemState state = STATE_WAITING;
unsigned long stateStartTime = 0;
unsigned long lastSensorRead = 0;
unsigned long lastCloudSend = 0;
unsigned long lastBlynkTry = 0;
int waterPulses = 0;
bool needsManualReset = false;
const char* alertReason = "";
const char* alertEvent  = "ph_alert";

bool waterOn = false;
bool deliveryOn = false;
bool manualMode = false;                 // always starts in Auto after a reboot
unsigned long manualWaterStart = 0, manualDeliveryStart = 0, manualLastCmd = 0;

bool lastSentWater = false, lastSentDelivery = false;
int  lastSentState = -1;

OneWire oneWire(ONE_WIRE_PIN);
DallasTemperature tempSensor(&oneWire);

float currentPH = 7.0;
float currentTDS = 0.0;
float currentTemp = 25.0;
bool sensorFault = false;

// ---------- RELAYS ----------
void relayWrite(int pin, bool on) {
  bool level = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(pin, level ? HIGH : LOW);
}
// Only one channel is ever on at a time.
void setWater(bool on) {
  if (on && deliveryOn) { deliveryOn = false; relayWrite(RELAY_DELIVERY, false); }
  waterOn = on; relayWrite(RELAY_WATER, on);
}
void setDelivery(bool on) {
  if (on && waterOn) { waterOn = false; relayWrite(RELAY_WATER, false); }
  deliveryOn = on; relayWrite(RELAY_DELIVERY, on);
}
void allOff() { setWater(false); setDelivery(false); }

// ---------- SENSORS ----------
float readAverageVoltage(int pin) {
  long sum = 0;
  const int samples = 20;
  for (int i = 0; i < samples; i++) { sum += analogRead(pin); delay(5); }
  return ((sum / (float)samples) / ADC_RESOLUTION) * VREF;
}
float readPH() { return PH_SLOPE * readAverageVoltage(PH_PIN) + PH_INTERCEPT; }
float readTDS(float tC) {
  float v = readAverageVoltage(TDS_PIN) / (1.0 + 0.02 * (tC - 25.0));
  float tds = (133.42 * v * v * v - 255.86 * v * v + 857.39 * v) * 0.5;
  if (tds < 0) tds = 0;
  return tds * TDS_K;
}
float readTemperature() {
  tempSensor.requestTemperatures();
  float t = tempSensor.getTempCByIndex(0);
  if (t == DEVICE_DISCONNECTED_C || t < -50 || t > 100) {
    Serial.println("WARNING: temperature read failed, using last value.");
    return currentTemp;
  }
  return t;
}
void readAllSensors() {
  currentTemp = readTemperature();
  currentPH   = readPH();
  currentTDS  = readTDS(currentTemp);
  sensorFault = isnan(currentPH) || currentPH < 0.0 || currentPH > 14.0 || currentTDS > 3000.0;
}
bool phUnsafe() { return currentPH < PH_MIN || currentPH > PH_MAX; }

// ---------- BLYNK HELPERS ----------
void notifyEvent(const char* code, const char* msg) {
  if (Blynk.connected()) Blynk.logEvent(code, msg);
}
void pushSensors() {
  if (!Blynk.connected()) return;

  Blynk.virtualWrite(V0, currentPH);
  Blynk.virtualWrite(V1, (int)currentTDS);
  Blynk.virtualWrite(V2, currentTemp);

  readingCounter++;
  Blynk.virtualWrite(V10, readingCounter);
}
void pushStatus() {
  if (!Blynk.connected()) return;
  Blynk.virtualWrite(V3, (int)state);
  Blynk.virtualWrite(V4, waterOn ? 1 : 0);
  Blynk.virtualWrite(V5, deliveryOn ? 1 : 0);
  Blynk.virtualWrite(V9, waterPulses);
  lastSentWater = waterOn; lastSentDelivery = deliveryOn; lastSentState = (int)state;
}

// ---------- STATE ENTRY ----------
void enterState(SystemState s) {
  state = s;
  stateStartTime = millis();
  switch (s) {
    case STATE_WAITING:
      allOff(); waterPulses = 0; needsManualReset = false;
      Serial.println(">> WAITING: add a measured amount of concentrate to the mixing tank.");
      break;
    case STATE_MONITOR:  allOff(); Serial.println(">> MONITOR"); break;
    case STATE_DILUTING:
      setWater(true); waterPulses++;
      Serial.printf(">> DILUTING: pulse %d of %d\n", waterPulses, MAX_WATER_PULSES);
      break;
    case STATE_SETTLING: allOff(); Serial.println(">> SETTLING"); break;
    case STATE_PUMPING:  setDelivery(true); Serial.println(">> PUMPING: delivering to the drip line"); break;
    case STATE_ALERT:
      allOff();
      Serial.printf(">> ALERT: %s\n", alertReason);
      notifyEvent(alertEvent, alertReason);
      break;
  }
  pushStatus();
}
void raiseAlert(const char* reason, const char* eventCode) {
  alertReason = reason; alertEvent = eventCode;
  enterState(STATE_ALERT);
}

// ---------- MANUAL MODE ----------
void setManualMode(bool m) {
  if (m == manualMode) return;
  manualMode = m;
  manualLastCmd = millis();
  allOff();
  if (m) {
    Serial.println("MODE: MANUAL (automatic control paused)");
  } else {
    Serial.println("MODE: AUTO");
    needsManualReset = false;      // operator has checked the tank
    enterState(STATE_WAITING);
  }
  if (Blynk.connected()) { Blynk.virtualWrite(V6, manualMode ? 1 : 0); Blynk.virtualWrite(V7, 0); Blynk.virtualWrite(V8, 0); }
  pushStatus();
}
void rejectManual(int buttonPin, const char* why, const char* eventCode) {
  Serial.printf("MANUAL REFUSED: %s\n", why);
  if (Blynk.connected()) Blynk.virtualWrite(buttonPin, 0);
  if (eventCode) notifyEvent(eventCode, why);
}
void handleManual(int channel, bool on) {
  int buttonPin = (channel == 0) ? V7 : V8;
  if (!manualMode) { rejectManual(buttonPin, "Switch to Manual mode first", NULL); return; }
  manualLastCmd = millis();
  if (!on) { if (channel == 0) setWater(false); else setDelivery(false); pushStatus(); return; }
  if (channel == 0) {
    if (waterPulses >= MAX_WATER_PULSES) { rejectManual(buttonPin, "Water pulse limit reached", "pulse_limit"); return; }
    setWater(true); manualWaterStart = millis(); waterPulses++;
  } else {
    if (currentTDS < TDS_MIN_VALID) { rejectManual(buttonPin, "Tank looks empty, delivery refused", "tank_empty"); return; }
    if (sensorFault || phUnsafe())  { rejectManual(buttonPin, "pH unsafe or sensor fault, delivery refused", "ph_alert"); return; }
    setDelivery(true); manualDeliveryStart = millis();
  }
  pushStatus();
}

BLYNK_CONNECTED() {
  // After any reconnect the app is put back in line with the device (always Auto at boot).
  Blynk.virtualWrite(V6, manualMode ? 1 : 0);
  Blynk.virtualWrite(V7, waterOn ? 1 : 0);
  Blynk.virtualWrite(V8, deliveryOn ? 1 : 0);
  pushStatus();
  pushSensors();
}
BLYNK_WRITE(V6) { setManualMode(param.asInt() == 1); }
BLYNK_WRITE(V7) { handleManual(0, param.asInt() == 1); }
BLYNK_WRITE(V8) { handleManual(1, param.asInt() == 1); }

// ---------- SETUP ----------
void setup() {
  // Relays off BEFORE they become outputs, so they do not click at boot.
  digitalWrite(RELAY_WATER,    RELAY_ACTIVE_LOW ? HIGH : LOW);
  digitalWrite(RELAY_DELIVERY, RELAY_ACTIVE_LOW ? HIGH : LOW);
  pinMode(RELAY_WATER, OUTPUT);
  pinMode(RELAY_DELIVERY, OUTPUT);
  allOff();

  Serial.begin(115200);
  delay(300);
  Serial.println("Bio-Reactor controller starting...");
  analogReadResolution(12);
  tempSensor.begin();
  readAllSensors();

#if RUN_MODE == 0
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);       // non-blocking: control starts at once
  Blynk.config(BLYNK_AUTH_TOKEN);
  enterState(STATE_WAITING);
#endif
}

// ---------- LOOP ----------
void loop() {
#if RUN_MODE == 1
  // CALIBRATION MODE: note the voltage in each reference solution.
  float vph = readAverageVoltage(PH_PIN), vtds = readAverageVoltage(TDS_PIN);
  float t = readTemperature();
  Serial.printf("pH voltage: %.4f V | pH (current formula): %.2f | TDS voltage: %.4f V | TDS: %.0f ppm | Temp: %.1f C\n",
                vph, PH_SLOPE * vph + PH_INTERCEPT, vtds, readTDS(t), t);
  delay(1000);
  return;
#elif RUN_MODE == 2
  // RELAY TEST: run with NO valve or pump connected first.
  Serial.println("Relay 1 ON");  relayWrite(RELAY_WATER, true);     delay(2000);
  relayWrite(RELAY_WATER, false); Serial.println("Relay 1 OFF");     delay(1000);
  Serial.println("Relay 2 ON");  relayWrite(RELAY_DELIVERY, true);  delay(2000);
  relayWrite(RELAY_DELIVERY, false); Serial.println("Relay 2 OFF");  delay(2000);
  return;
#endif

  unsigned long now = millis();

  // --- Blynk (never blocks a running channel) ---
  if (WiFi.status() == WL_CONNECTED) {
    if (Blynk.connected()) Blynk.run();
    else if (!waterOn && !deliveryOn && now - lastBlynkTry >= BLYNK_RETRY_MS) {
      lastBlynkTry = now;
      Blynk.connect(3000);
    }
  }

  // --- Sensors ---
  if (now - lastSensorRead >= SENSOR_INTERVAL_MS) {
    lastSensorRead = now;
    readAllSensors();
    Serial.printf("pH: %.2f | TDS: %.0f ppm | Temp: %.1f C | State: %d | Mode: %s | Water: %d | Delivery: %d | Pulses: %d\n",
                  currentPH, currentTDS, currentTemp, (int)state, manualMode ? "MANUAL" : "AUTO",
                  waterOn, deliveryOn, waterPulses);
  }

  // --- Cloud updates ---
  if (now - lastCloudSend >= CLOUD_INTERVAL_MS) {
    lastCloudSend = now;
    pushSensors();          // status is sent only when it changes (saves messages)
  }
  if (waterOn != lastSentWater || deliveryOn != lastSentDelivery || (int)state != lastSentState) pushStatus();

  // --- Manual mode ---
  if (manualMode) {
    if (waterOn && now - manualWaterStart >= MANUAL_RUN_MAX_MS) { setWater(false); Blynk.virtualWrite(V7, 0); pushStatus(); }
    if (deliveryOn) {
      bool unsafe = currentTDS < TDS_MIN_VALID || sensorFault || phUnsafe();
      if (unsafe || now - manualDeliveryStart >= MANUAL_RUN_MAX_MS) {
        setDelivery(false); Blynk.virtualWrite(V8, 0); pushStatus();
        if (unsafe) notifyEvent("tank_empty", "Manual delivery stopped for safety");
      }
    }
    if (!waterOn && !deliveryOn && now - manualLastCmd >= MANUAL_IDLE_TIMEOUT_MS) setManualMode(false);
    return;   // automatic control is paused in manual mode
  }

  // --- Automatic state machine ---
  switch (state) {
    case STATE_WAITING:
      if (currentTDS >= TDS_MIN_VALID) enterState(STATE_MONITOR);
      break;

    case STATE_MONITOR:
      if (currentTDS < TDS_MIN_VALID) {
        enterState(STATE_WAITING);
      } else if (sensorFault) {
        raiseAlert("Sensor reading out of range", "ph_alert");
      } else if (phUnsafe()) {
        raiseAlert("pH out of safe range", "ph_alert");
      } else if (currentTDS > TDS_TARGET + TDS_HYSTERESIS) {
        if (waterPulses >= MAX_WATER_PULSES) {
          needsManualReset = true;
          raiseAlert("Water pulse limit reached", "pulse_limit");
        } else {
          enterState(STATE_DILUTING);
        }
      } else {
        enterState(STATE_PUMPING);
      }
      break;

    case STATE_DILUTING:
      if (now - stateStartTime >= WATER_PULSE_MS) enterState(STATE_SETTLING);
      break;

    case STATE_SETTLING:
      if (now - stateStartTime >= SETTLE_MS) { readAllSensors(); enterState(STATE_MONITOR); }
      break;

    case STATE_PUMPING:
      if (currentTDS < TDS_MIN_VALID) {
        notifyEvent("tank_empty", "Tank looks empty, delivery stopped");
        enterState(STATE_WAITING);
      } else if (sensorFault || phUnsafe()) {
        raiseAlert("pH out of safe range during delivery", "ph_alert");
      } else if (now - stateStartTime >= PUMP_RUN_MS) {
        waterPulses = 0;
        enterState(STATE_WAITING);
      }
      break;

    case STATE_ALERT:
      // Pulse-limit alerts need an operator: switch to Manual and back to Auto, or press EN.
      if (!needsManualReset && now - stateStartTime >= ALERT_RECHECK_MS) {
        currentPH = readPH();
        sensorFault = isnan(currentPH) || currentPH < 0.0 || currentPH > 14.0;
        if (!sensorFault && !phUnsafe()) enterState(STATE_MONITOR);
        else stateStartTime = now;
      }
      break;
  }
}
