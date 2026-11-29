#include <WiFiS3.h>
#include <WiFiSSLClient.h>
#include <DHT.h>

// ================= ตั้งค่า Wi-Fi และ Firebase =================
#define WIFI_SSID "Galaxy A23 B3E3"
#define WIFI_PASSWORD "cxty2600"

#define API_KEY "AIzaSyAsTEIrYZ9J84YshhJbSmZOGxKRQ7p0Mqw"
#define DATABASE_URL "https://dht-test-19700-default-rtdb.asia-southeast1.firebasedatabase.app/"

#define USER_EMAIL "jame500@gmail.com"
#define USER_PASSWORD "1234567890"

// ================= ตั้งค่า DHT22 และ Relay (2 ช่อง) =================
#define DHTPIN 14
#define DHTTYPE DHT22
DHT dht(DHTPIN, DHTTYPE);

#define RELAY_CH1 12
#define RELAY_CH2 13

#define RELAY_ON  LOW
#define RELAY_OFF HIGH

const char* AUTH_HOST = "identitytoolkit.googleapis.com";

String firebaseHost = "";
String idToken = "";
unsigned long tokenExpiresAtMs = 0;

unsigned long lastSensorMillis = 0;
const unsigned long sensorInterval = 3000;

unsigned long lastRelayPollMillis = 0;
const unsigned long relayPollInterval = 500;

String lastReportedError = "";

String extractHostFromUrl(const String &url) {
  String host = url;
  if (host.startsWith("https://")) host.remove(0, 8);
  else if (host.startsWith("http://")) host.remove(0, 7);
  int slashIdx = host.indexOf('/');
  if (slashIdx >= 0) host = host.substring(0, slashIdx);
  return host;
}

String escapeJsonString(const String &input) {
  String out = input;
  out.replace("\\", "\\\\");
  out.replace("\"", "\\\"");
  out.replace("\n", " ");
  out.replace("\r", " ");
  return out;
}

// อ่าน HTTP body โดยรองรับทั้ง Content-Length ปกติและ Transfer-Encoding: chunked
String readHttpBody(WiFiSSLClient &client, unsigned long timeoutMs = 5000) {
  unsigned long start = millis();
  while (!client.available() && millis() - start < timeoutMs) {
    delay(10);
  }

  int statusCode = -1;
  bool isChunked = false;
  bool headersEnded = false;

  if (client.available()) {
    String statusLine = client.readStringUntil('\n');
    int sp = statusLine.indexOf(' ');
    if (sp > 0) {
      statusCode = statusLine.substring(sp + 1, sp + 4).toInt();
    }
  }

  while ((client.connected() || client.available()) && !headersEnded && millis() - start < timeoutMs) {
    while (client.available()) {
      String line = client.readStringUntil('\n');
      line.trim();
      if (line.length() == 0) {
        headersEnded = true;
        break;
      }
      String lower = line;
      lower.toLowerCase();
      if (lower.startsWith("transfer-encoding:") && lower.indexOf("chunked") >= 0) {
        isChunked = true;
      }
    }
  }

  String body = "";
  start = millis();
  if (!isChunked) {
    while ((client.connected() || client.available()) && millis() - start < timeoutMs) {
      while (client.available()) {
        body += (char)client.read();
        start = millis();
      }
      delay(5);
    }
  } else {
    while ((client.connected() || client.available()) && millis() - start < timeoutMs) {
      while (!client.available() && millis() - start < timeoutMs) {
        delay(5);
      }
      if (!client.available()) break;

      String sizeLine = client.readStringUntil('\n');
      sizeLine.trim();
      int semiIdx = sizeLine.indexOf(';');
      if (semiIdx >= 0) sizeLine = sizeLine.substring(0, semiIdx);

      long chunkSize = strtol(sizeLine.c_str(), nullptr, 16);
      if (chunkSize <= 0) {
        while (client.available()) client.read();
        break;
      }

      long remaining = chunkSize;
      while (remaining > 0 && millis() - start < timeoutMs) {
        if (client.available()) {
          body += (char)client.read();
          remaining--;
          start = millis();
        } else {
          delay(5);
        }
      }
      // อ่าน \r\n ท้ายแต่ละ chunk
      if (client.available()) client.readStringUntil('\n');
    }
  }

  client.stop();
  Serial.print("[HTTP] status=");
  Serial.println(statusCode);
  return body;
}

bool signInWithEmailPassword() {
  if (WiFi.status() != WL_CONNECTED) return false;

  WiFiSSLClient authClient;
  if (!authClient.connect(AUTH_HOST, 443)) {
    Serial.println("[AUTH] Failed to connect to identitytoolkit.googleapis.com");
    return false;
  }

  String endpoint = "/v1/accounts:signInWithPassword?key=" + String(API_KEY);
  String payload = "{\"email\":\"" + escapeJsonString(USER_EMAIL) +
                   "\",\"password\":\"" + escapeJsonString(USER_PASSWORD) +
                   "\",\"returnSecureToken\":true}";

  authClient.print("POST " + endpoint + " HTTP/1.1\r\n");
  authClient.print("Host: " + String(AUTH_HOST) + "\r\n");
  authClient.print("Content-Type: application/json\r\n");
  authClient.print("Content-Length: " + String(payload.length()) + "\r\n");
  authClient.print("Connection: close\r\n\r\n");
  authClient.print(payload);

  String body = readHttpBody(authClient, 5000);

  int keyIdx = body.indexOf("\"idToken\"");
  if (keyIdx < 0) {
    Serial.println("[AUTH] idToken not found in response");
    Serial.println("[AUTH] body: " + body);
    return false;
  }

  int colonIdx = body.indexOf(':', keyIdx + 9);
  int tokenStart = body.indexOf('"', colonIdx + 1);
  int tokenEnd = (tokenStart >= 0) ? body.indexOf('"', tokenStart + 1) : -1;
  if (tokenStart < 0 || tokenEnd < 0) return false;

  idToken = body.substring(tokenStart + 1, tokenEnd);
  tokenExpiresAtMs = millis() + (3500UL * 1000UL);
  Serial.println("[AUTH] Firebase sign-in success");
  return true;
}

bool ensureFirebaseReady() {
  if (WiFi.status() != WL_CONNECTED) return false;
  if (idToken.length() == 0 || millis() >= tokenExpiresAtMs) {
    signInWithEmailPassword();
  }
  // คืนค่า true เพื่อให้ลองเรียก RTDB ได้แม้ idToken ว่าง (กรณี Rules เปิดอ่าน/เขียน)
  return true;
}

String buildDbUrl(const String &path) {
  String url = path;
  if (!url.startsWith("/")) url = "/" + url;
  url += ".json";
  if (idToken.length() > 0) {
    url += "?auth=" + idToken;
  }
  return url;
}

bool firebasePutJson(const String &path, const String &jsonPayload) {
  if (!ensureFirebaseReady()) return false;

  WiFiSSLClient dbClient;
  if (!dbClient.connect(firebaseHost.c_str(), 443)) return false;

  String endpoint = buildDbUrl(path);
  dbClient.print("PUT " + endpoint + " HTTP/1.1\r\n");
  dbClient.print("Host: " + firebaseHost + "\r\n");
  dbClient.print("Content-Type: application/json\r\n");
  dbClient.print("Content-Length: " + String(jsonPayload.length()) + "\r\n");
  dbClient.print("Connection: close\r\n\r\n");
  dbClient.print(jsonPayload);

  String body = readHttpBody(dbClient, 4000);
  body.trim();
  return body.length() > 0 && body.indexOf("\"error\"") < 0;
}

bool firebaseGetBool(const String &path, bool &outValue) {
  if (!ensureFirebaseReady()) return false;

  WiFiSSLClient dbClient;
  if (!dbClient.connect(firebaseHost.c_str(), 443)) return false;

  String endpoint = buildDbUrl(path);
  dbClient.print("GET " + endpoint + " HTTP/1.1\r\n");
  dbClient.print("Host: " + firebaseHost + "\r\n");
  dbClient.print("Connection: close\r\n\r\n");

  String body = readHttpBody(dbClient, 4000);
  body.trim();

  if (body == "true" || body == "1") {
    outValue = true;
    return true;
  }
  if (body == "false" || body == "0") {
    outValue = false;
    return true;
  }
  return false;
}

void reportError(const String &errorMsg) {
  Serial.println("[ERROR] " + errorMsg);
  if (WiFi.status() == WL_CONNECTED && errorMsg != lastReportedError) {
    lastReportedError = errorMsg;
    String payload = "{\"lastError\":\"" + escapeJsonString(errorMsg) +
                     "\",\"updatedAtMs\":" + String(millis()) + "}";
    firebasePutJson("/system", payload);
  }
}

void clearErrorIfRecovered() {
  if (lastReportedError != "" && WiFi.status() == WL_CONNECTED) {
    lastReportedError = "";
    String payload = "{\"lastError\":\"OK\",\"updatedAtMs\":" + String(millis()) + "}";
    firebasePutJson("/system", payload);
  }
}

void applyRelayState(int pin, bool state) {
  digitalWrite(pin, state ? RELAY_ON : RELAY_OFF);
}

void syncRelaysFromFirebase() {
  if (WiFi.status() != WL_CONNECTED) return;

  bool r1 = false;
  bool r2 = false;

  if (firebaseGetBool("/relays/ch1", r1)) {
    applyRelayState(RELAY_CH1, r1);
  } else {
    reportError("Read /relays/ch1 failed");
  }

  if (firebaseGetBool("/relays/ch2", r2)) {
    applyRelayState(RELAY_CH2, r2);
  } else {
    reportError("Read /relays/ch2 failed");
  }
}

void updateSensorToFirebase() {
  if (WiFi.status() != WL_CONNECTED) {
    reportError("Wi-Fi disconnected");
    return;
  }

  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();

  if (isnan(humidity) || isnan(temperature)) {
    reportError("Failed to read from DHT22 sensor");
    return;
  }

  clearErrorIfRecovered();
  Serial.print("Temp: ");
  Serial.print(temperature, 2);
  Serial.print(" C | Humidity: ");
  Serial.print(humidity, 2);
  Serial.println(" %");

  // ตรงกับโครงสร้าง /Sensor/Temperature และ /Sensor/Humidity ในฐานข้อมูล
  String payload = "{\"Temperature\":" + String(temperature, 2) +
                   ",\"Humidity\":" + String(humidity, 2) + "}";
  if (!firebasePutJson("/Sensor", payload)) {
    reportError("Send DHT22 data to /Sensor failed");
  }
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 15000) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\nConnected! IP: ");
    Serial.println(WiFi.localIP());
    signInWithEmailPassword();
  } else {
    Serial.println("\nWi-Fi connection timeout");
  }
}

void setup() {
  Serial.begin(115200);
  dht.begin();

  firebaseHost = extractHostFromUrl(DATABASE_URL);

  pinMode(RELAY_CH1, OUTPUT);
  pinMode(RELAY_CH2, OUTPUT);
  digitalWrite(RELAY_CH1, RELAY_OFF);
  digitalWrite(RELAY_CH2, RELAY_OFF);

  connectWiFi();
}

void loop() {
  unsigned long now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }

  if (now - lastRelayPollMillis >= relayPollInterval) {
    lastRelayPollMillis = now;
    syncRelaysFromFirebase();
  }

  if (now - lastSensorMillis >= sensorInterval) {
    lastSensorMillis = now;
    updateSensorToFirebase();
  }
}