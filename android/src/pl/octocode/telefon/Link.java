package pl.octocode.telefon;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Połączenie z komputerem. Każde zapytanie idzie przez HTTPS, a jedynym dowodem tożsamości komputera jest odcisk SHA-256
 * jego certyfikatu, zapamiętany przy parowaniu. Nazwa hosta i łańcuch nie mają znaczenia, bo certyfikat jest własny.
 */
final class Link {
  static final int PORT = 8768;
  /** Błąd z komunikatem dla człowieka, od komputera albo od nas. Inne wyjątki pokazujemy jako brak połączenia. */
  static final class Said extends IOException { Said(String message) { super(message); } }
  final SharedPreferences prefs;

  Link(Context context) { prefs = context.getSharedPreferences("octo", Context.MODE_PRIVATE); }

  boolean paired() { return !prefs.getString("token", "").isEmpty() && !prefs.getString("fp", "").isEmpty(); }
  String host() { return prefs.getString("host", ""); }
  int port() { return prefs.getInt("port", PORT); }
  String name() { return prefs.getString("name", ""); }
  void forget() { prefs.edit().clear().apply(); }
  void save(String host, int port, String fp, String token, String name) {
    prefs.edit().putString("host", host).putInt("port", port).putString("fp", fp).putString("token", token).putString("name", name).apply();
  }
  void move(String host) { prefs.edit().putString("host", host).apply(); }

  // --- przypinanie certyfikatu

  static String sha256(byte[] data) {
    try {
      byte[] h = MessageDigest.getInstance("SHA-256").digest(data);
      StringBuilder s = new StringBuilder();
      for (byte b : h) s.append(String.format("%02x", b & 255));
      return s.toString();
    } catch (Exception e) { throw new IllegalStateException(e); }
  }

  /** Odcisk widziany w ostatnim połączeniu. Przy parowaniu `pin` jest pusty, a odcisk potwierdza kod porównany przez człowieka. */
  static final class Pin implements X509TrustManager {
    final String pin;
    volatile String seen = "";
    Pin(String pin) { this.pin = pin; }
    @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
      if (chain == null || chain.length == 0) throw new CertificateException("Brak certyfikatu");
      seen = sha256(chain[0].getEncoded());
      if (pin != null && !pin.equalsIgnoreCase(seen)) throw new CertificateException("Inny certyfikat niż przy parowaniu");
    }
    @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException { throw new CertificateException(); }
    @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
  }
  private static final HostnameVerifier ANY_NAME = (name, session) -> true;
  private SSLSocketFactory factory;
  private String factoryPin = "";

  private synchronized SSLSocketFactory factory(Pin pin) throws IOException {
    if (pin.pin != null && pin.pin.equals(factoryPin) && factory != null) return factory;
    try {
      SSLContext ctx = SSLContext.getInstance("TLS");
      ctx.init(null, new TrustManager[] { pin }, new SecureRandom());
      if (pin.pin == null) return ctx.getSocketFactory();
      factoryPin = pin.pin;
      return factory = ctx.getSocketFactory();
    } catch (Exception e) { throw new IOException(e); }
  }

  HttpsURLConnection open(String host, int port, String path, Pin pin) throws IOException {
    URL url = new URL("https", host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host, port, path);
    HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
    c.setSSLSocketFactory(factory(pin));
    c.setHostnameVerifier(ANY_NAME);
    c.setConnectTimeout(4000);
    c.setReadTimeout(30000);
    c.setUseCaches(false);
    String token = prefs.getString("token", "");
    // klucz dostaje tylko komputer, z którym telefon jest sparowany
    if (!token.isEmpty() && pin.pin != null && pin.pin.equalsIgnoreCase(prefs.getString("fp", ""))) c.setRequestProperty("Authorization", "Bearer " + token);
    return c;
  }
  HttpsURLConnection open(String path) throws IOException { return open(host(), port(), path, new Pin(prefs.getString("fp", ""))); }

  static byte[] read(InputStream in) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[16384];
    for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
    return out.toByteArray();
  }
  static String text(HttpsURLConnection c) throws IOException {
    InputStream in = c.getResponseCode() >= 400 ? c.getErrorStream() : c.getInputStream();
    return in == null ? "" : new String(read(in), StandardCharsets.UTF_8);
  }

  /** Odpowiedź serwera: kod, typ i treść. */
  static final class Reply {
    final int status; final String type; final byte[] body; final Map<String, String> headers = new LinkedHashMap<>();
    Reply(int status, String type, byte[] body) { this.status = status; this.type = type; this.body = body; }
  }
  Reply get(String path) throws IOException {
    HttpsURLConnection c = open(path);
    try {
      int status = c.getResponseCode();
      InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
      Reply r = new Reply(status, c.getContentType(), in == null ? new byte[0] : read(in));
      String cache = c.getHeaderField("Cache-Control");
      if (cache != null) r.headers.put("Cache-Control", cache);
      return r;
    } finally { c.disconnect(); }
  }
  Reply post(String path, String json) throws IOException {
    HttpsURLConnection c = open(path);
    try {
      byte[] body = json.getBytes(StandardCharsets.UTF_8);
      c.setRequestMethod("POST");
      c.setDoOutput(true);
      c.setFixedLengthStreamingMode(body.length);
      c.setRequestProperty("Content-Type", "application/json");
      try (OutputStream out = c.getOutputStream()) { out.write(body); }
      return new Reply(c.getResponseCode(), c.getContentType(), text(c).getBytes(StandardCharsets.UTF_8));
    } finally { c.disconnect(); }
  }
  /** Plik z telefonu idzie strumieniem, bez wczytywania całego do pamięci. Zwraca ścieżkę na komputerze. */
  String upload(String name, InputStream in) throws IOException {
    HttpsURLConnection c = open("/api/upload?name=" + java.net.URLEncoder.encode(name, "UTF-8"));
    try {
      c.setRequestMethod("POST");
      c.setDoOutput(true);
      c.setChunkedStreamingMode(64 * 1024);
      c.setReadTimeout(120000);
      try (OutputStream out = c.getOutputStream()) {
        byte[] buf = new byte[64 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
      }
      JSONObject r = new JSONObject(text(c));
      if (c.getResponseCode() != 200) throw new IOException(r.optString("error", "HTTP " + c.getResponseCode()));
      return r.getString("path");
    } catch (org.json.JSONException e) { throw new IOException(e); } finally { c.disconnect(); }
  }

  // --- parowanie

  /** Kod do porównania na obu ekranach, ten sam wzór co w desktop/cert.cjs. */
  static String code(String fp, String nonce) {
    try {
      byte[] h = MessageDigest.getInstance("SHA-256").digest((fp.toLowerCase() + ":" + nonce).getBytes(StandardCharsets.UTF_8));
      long n = ((h[0] & 255L) << 24) | ((h[1] & 255L) << 16) | ((h[2] & 255L) << 8) | (h[3] & 255L);
      return String.format("%06d", n % 1000000L);
    } catch (Exception e) { throw new IllegalStateException(e); }
  }
  interface Pairing { void code(String code, String name); }
  private volatile HttpsURLConnection pairing;
  void cancelPair() { HttpsURLConnection c = pairing; if (c != null) c.disconnect(); }

  /** Pyta komputer o odcisk, pokazuje kod, a potem czeka do dwóch minut na Zezwól. Oba zapytania idą do tego samego certyfikatu. */
  void pair(String host, int port, String device, Pairing ui) throws IOException {
    Pin first = new Pin(null);
    String name;
    HttpsURLConnection hello = open(host, port, "/api/hello", first);
    try {
      if (hello.getResponseCode() != 200) throw new Said("Ten adres nie należy do OctoCode");
      JSONObject h = new JSONObject(text(hello));
      if (!"OctoCode".equals(h.optString("app"))) throw new Said("Ten adres nie należy do OctoCode");
      name = h.optString("name", host);
    } catch (org.json.JSONException e) { throw new Said("Ten adres nie należy do OctoCode"); } finally { hello.disconnect(); }
    String fp = first.seen;
    byte[] random = new byte[16];
    new SecureRandom().nextBytes(random);
    StringBuilder nonce = new StringBuilder();
    for (byte b : random) nonce.append(String.format("%02x", b & 255));
    ui.code(code(fp, nonce.toString()), name);
    Pin same = new Pin(fp);
    HttpsURLConnection c = open(host, port, "/api/pair", same);
    pairing = c;
    try {
      byte[] body = new JSONObject().put("device", device).put("nonce", nonce.toString()).toString().getBytes(StandardCharsets.UTF_8);
      c.setRequestMethod("POST");
      c.setDoOutput(true);
      c.setReadTimeout(130000);
      c.setFixedLengthStreamingMode(body.length);
      c.setRequestProperty("Content-Type", "application/json");
      try (OutputStream out = c.getOutputStream()) { out.write(body); }
      JSONObject r = new JSONObject(text(c));
      if (c.getResponseCode() != 200) throw new Said(r.optString("error", "Brak połączenia z komputerem"));
      if (!fp.equalsIgnoreCase(r.optString("fp"))) throw new Said("Inny certyfikat niż przy parowaniu");
      save(host, port, fp, r.getString("token"), r.optString("name", name));
    } catch (org.json.JSONException e) { throw new Said("Zła odpowiedź komputera"); } finally { pairing = null; c.disconnect(); }
  }

  // --- wyszukiwanie w sieci

  interface Found { void found(JSONObject pc); }
  /** Rozgłoszenie UDP przez `ms` milisekund. `fp` zawęża wynik do jednego komputera. */
  /** Dodatkowe adresy do zapytania wprost i port wyszukiwania. Zmienia je tylko test. */
  final List<InetAddress> extra = new ArrayList<>();
  int discoveryPort = PORT;
  void discover(int ms, String fp, Found found) {
    List<InetAddress> targets = new ArrayList<>(extra);
    try {
      targets.add(InetAddress.getByName("255.255.255.255"));
      for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        if (!n.isUp() || n.isLoopback()) continue;
        for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) targets.add(a.getBroadcast());
      }
    } catch (Exception ignored) { }
    List<String> seen = new ArrayList<>();
    byte[] ask = "{\"octo\":\"szukam\"}".getBytes(StandardCharsets.UTF_8);
    try (DatagramSocket s = new DatagramSocket()) {
      s.setBroadcast(true);
      s.setSoTimeout(300);
      long end = System.currentTimeMillis() + ms, next = 0;
      byte[] buf = new byte[2048];
      while (System.currentTimeMillis() < end) {
        if (System.currentTimeMillis() >= next) {
          for (InetAddress t : targets) try { s.send(new DatagramPacket(ask, ask.length, t, discoveryPort)); } catch (IOException ignored) { }
          next = System.currentTimeMillis() + 700;
        }
        DatagramPacket p = new DatagramPacket(buf, buf.length);
        try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
        try {
          JSONObject r = new JSONObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
          if (!"jestem".equals(r.optString("octo"))) continue;
          String key = r.optString("fp");
          if (fp != null && !fp.equalsIgnoreCase(key)) continue;
          if (seen.contains(key)) continue;
          seen.add(key);
          r.put("host", p.getAddress().getHostAddress());
          found.found(r);
          if (fp != null) return;
        } catch (Exception ignored) { }
      }
    } catch (IOException ignored) { }
  }

  static JSONArray one(JSONObject o) { JSONArray a = new JSONArray(); a.put(o); return a; }
}
