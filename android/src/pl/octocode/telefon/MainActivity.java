package pl.octocode.telefon;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;

/**
 * Okno OctoCode z komputera w WebView. Strona ma adres https://octo.phone, a każde jej zapytanie przechwytujemy i pobieramy
 * z komputera przez przypięte HTTPS. Akcje i zdarzenia idą przez OctoNative, więc strona sama nie łączy się z siecią.
 */
public class MainActivity extends Activity {
  private static final String ORIGIN = "https://octo.phone", TAG = "OctoCode";
  private static final int MIC = 1, FILES = 2;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final ExecutorService pool = Executors.newFixedThreadPool(4);
  private WebView web;
  private Link link;
  private Voice voice;
  private volatile Thread stream;
  private volatile boolean streaming;
  private volatile HttpsURLConnection events;
  private String micLang;
  private int filesId = -1;

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    link = new Link(this);
    voice = new Voice(this, e -> js("__octoVoice", JSONObject.quote(e.toString())));
    web = new WebView(this);
    web.setBackgroundColor(0xff17181d);
    getWindow().getDecorView().setBackgroundColor(0xff17181d);
    // WebView nie odsuwa treści o własny padding, więc odstęp od pasków dostaje kontener
    android.widget.FrameLayout root = new android.widget.FrameLayout(this);
    root.setBackgroundColor(0xff17181d);
    root.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
    setContentView(root);
    // Android 15 rysuje pod paskami systemu, więc odsuwamy okno od nich i od klawiatury
    if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((v, insets) -> {
      Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
      v.setPadding(i.left, i.top, i.right, i.bottom);
      return WindowInsets.CONSUMED;
    });
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setSupportMultipleWindows(false);
    s.setMediaPlaybackRequiresUserGesture(true);
    web.addJavascriptInterface(new Bridge(), "OctoNative");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) { return serve(req.getUrl()); }
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
        Uri u = req.getUrl();
        if ("octo.phone".equals(u.getHost())) return false;
        outside(u.toString());
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.d(TAG, m.message()); return true; }
      @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
    });
    home();
  }

  private void home() {
    stopStream();
    web.loadUrl(link.paired() ? ORIGIN + "/" : ORIGIN + "/pair.html");
  }

  // --- strony: parowanie z aplikacji, reszta z komputera

  private static final String[] LOCAL = { "/pair.html", "/pair.js", "/pair.css", "/octo.svg" };
  private WebResourceResponse serve(Uri u) {
    if (!"octo.phone".equals(u.getHost()) || !"https".equals(u.getScheme())) return blank(404);
    String path = u.getPath() == null || u.getPath().isEmpty() ? "/" : u.getPath();
    for (String local : LOCAL) if (local.equals(path)) {
      try {
        return response(200, type(path), getAssets().open(path.substring(1)), null);
      } catch (IOException e) { return blank(404); }
    }
    if (!link.paired()) return blank(404);
    String query = u.getEncodedQuery();
    // pliki okna mają skrót treści w nazwie, więc raz pobrane zostają w pamięci podręcznej aplikacji
    java.io.File cached = path.matches("/assets/[\\w.-]+") ? new java.io.File(getCacheDir(), "okno" + path) : null;
    if (cached != null && cached.isFile()) {
      try { return response(200, type(path), new java.io.FileInputStream(cached), null); } catch (IOException ignored) { }
    }
    try {
      Link.Reply r = link.get(query == null ? path : path + "?" + query);
      if (cached != null && r.status == 200) {
        java.io.File tmp = new java.io.File(cached.getPath() + ".tmp");
        if (cached.getParentFile().isDirectory() || cached.getParentFile().mkdirs()) {
          try (java.io.FileOutputStream out = new java.io.FileOutputStream(tmp)) { out.write(r.body); } catch (IOException ignored) { }
          if (!tmp.renameTo(cached)) tmp.delete();
        }
      }
      if (r.status == 401) { ui.post(this::revoked); return blank(401); }
      return response(r.status, r.type == null ? type(path) : r.type, new ByteArrayInputStream(r.body), r.headers);
    } catch (IOException e) {
      Log.w(TAG, "Nie pobrano " + path + ": " + e);
      if (path.equals("/") || path.equals("/index.html")) ui.post(this::offline);
      return blank(502);
    }
  }
  private static String type(String path) {
    if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
    if (path.endsWith(".css")) return "text/css; charset=utf-8";
    if (path.endsWith(".svg")) return "image/svg+xml";
    if (path.endsWith(".png")) return "image/png";
    if (path.endsWith(".woff2")) return "font/woff2";
    if (path.endsWith(".woff")) return "font/woff";
    if (path.endsWith(".webp")) return "image/webp";
    return "text/html; charset=utf-8";
  }
  private static WebResourceResponse response(int status, String type, InputStream body, Map<String, String> headers) {
    String mime = type, charset = null;
    int semi = type.indexOf(';');
    if (semi >= 0) {
      mime = type.substring(0, semi).trim();
      int cs = type.indexOf("charset=");
      charset = cs >= 0 ? type.substring(cs + 8).trim() : null;
    }
    Map<String, String> h = headers == null ? new HashMap<>() : new HashMap<>(headers);
    String reason = status == 200 ? "OK" : status == 404 ? "Not Found" : status == 401 ? "Unauthorized" : "Error";
    return new WebResourceResponse(mime, charset, status, reason, h, body);
  }
  private static WebResourceResponse blank(int status) { return response(status, "text/plain", new ByteArrayInputStream(new byte[0]), null); }

  /** Komputer nie odpowiada: może zmienił adres w sieci, więc szukamy go po odcisku certyfikatu. */
  private boolean seeking;
  private void offline() {
    if (seeking) return;
    seeking = true;
    String fp = link.prefs.getString("fp", "");
    pool.execute(() -> {
      final String[] moved = { null };
      link.discover(2500, fp, pc -> moved[0] = pc.optString("host"));
      ui.post(() -> {
        seeking = false;
        if (moved[0] != null && !moved[0].isEmpty() && !moved[0].equals(link.host())) { link.move(moved[0]); home(); }
        else web.loadUrl(ORIGIN + "/pair.html?offline=1");
      });
    });
  }
  private void revoked() {
    link.forget();
    home();
  }

  // --- zdarzenia z komputera: jedna ramka JSON na linię

  private void startStream() {
    stopStream();
    streaming = true;
    Thread t = new Thread(() -> {
      int wait = 500, failures = 0;
      while (streaming && Thread.currentThread() == stream) {
        try {
          HttpsURLConnection c = link.open("/api/events");
          c.setReadTimeout(45000);
          events = c;
          int status = c.getResponseCode();
          if (status == 401) { ui.post(this::revoked); return; }
          if (status != 200) throw new IOException("HTTP " + status);
          wait = 500; failures = 0;
          BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8), 65536);
          for (String line; (line = in.readLine()) != null && streaming; ) if (!line.isEmpty()) js("__octoEvent", JSONObject.quote(line));
        } catch (IOException e) {
          Log.w(TAG, "Strumień: " + e);
        } finally {
          HttpsURLConnection c = events;
          if (c != null) c.disconnect();
        }
        if (!streaming) return;
        js("__octoLink", "'offline'");
        if (++failures == 3) { String fp = link.prefs.getString("fp", ""); link.discover(2000, fp, pc -> { String h = pc.optString("host"); if (!h.isEmpty() && !h.equals(link.host())) link.move(h); }); }
        try { Thread.sleep(wait); } catch (InterruptedException e) { return; }
        wait = Math.min(wait * 2, 8000);
      }
    }, "octo-events");
    stream = t;
    t.start();
  }
  private void stopStream() {
    streaming = false;
    Thread t = stream;
    stream = null;
    HttpsURLConnection c = events;
    if (c != null) pool.execute(c::disconnect);
    if (t != null) t.interrupt();
  }

  /** Wywołanie funkcji strony z gotowym argumentem w JS. Zawsze w wątku interfejsu. */
  private volatile boolean gone;
  private void js(String fn, String arg) {
    String code = "window." + fn + "&&window." + fn + "(" + arg + ")";
    if (Looper.myLooper() == Looper.getMainLooper()) { if (!gone) web.evaluateJavascript(code, null); }
    else ui.post(() -> { if (!gone) web.evaluateJavascript(code, null); });
  }
  private void reply(int id, boolean ok, String text) { js("__octoReply", id + "," + ok + "," + JSONObject.quote(text)); }

  // --- most dla strony

  final class Bridge {
    @JavascriptInterface public void ready() { ui.post(MainActivity.this::startStream); }
    @JavascriptInterface public void request(int id, String path, String body) {
      if (!path.startsWith("/api/")) { reply(id, false, "{\"error\":\"Zła ścieżka\"}"); return; }
      pool.execute(() -> {
        try {
          Link.Reply r = link.post(path, body);
          String text = new String(r.body, StandardCharsets.UTF_8);
          if (r.status == 401) ui.post(MainActivity.this::revoked);
          reply(id, r.status < 400, text);
        } catch (IOException e) { reply(id, false, "{\"error\":\"Brak połączenia z komputerem\"}"); }
      });
    }
    @JavascriptInterface public void pickFiles(int id) { ui.post(() -> files(id)); }
    @JavascriptInterface public boolean copy(String text) {
      ui.post(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("OctoCode", text)));
      return true;
    }
    @JavascriptInterface public void open(String url) { ui.post(() -> outside(url)); }
    @JavascriptInterface public void listen(String lang) { ui.post(() -> mic(lang)); }
    @JavascriptInterface public void stopListening() { ui.post(voice::stop); }
    @JavascriptInterface public void cancelListening() { ui.post(voice::cancel); }
    @JavascriptInterface public void speak(String text, String lang) { ui.post(() -> voice.speak(text, lang)); }
    @JavascriptInterface public void hush() { ui.post(voice::hush); }
    @JavascriptInterface public void forget() { ui.post(() -> { link.forget(); home(); }); }
    @JavascriptInterface public void retry() { ui.post(MainActivity.this::home); }
    @JavascriptInterface public String deviceName() {
      String brand = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER, model = Build.MODEL == null ? "Android" : Build.MODEL;
      if (!brand.isEmpty() && !model.toLowerCase().startsWith(brand.toLowerCase())) model = Character.toUpperCase(brand.charAt(0)) + brand.substring(1) + " " + model;
      return model;
    }
    @JavascriptInterface public String saved() {
      if (!link.paired()) return "";
      try { return new JSONObject().put("name", link.name()).put("host", link.host()).put("port", link.port()).toString(); } catch (Exception e) { return ""; }
    }
    @JavascriptInterface public void discover() {
      pool.execute(() -> {
        link.discover(3000, null, pc -> js("__octoFound", JSONObject.quote(Link.one(pc).toString())));
        js("__octoFound", "'[]',true");
      });
    }
    @JavascriptInterface public void pair(String host, int port, String device) {
      pool.execute(() -> {
        try {
          link.pair(host, port, device, (code, name) -> event("code", "code", code));
          ui.post(MainActivity.this::home);
        } catch (IOException e) {
          event("error", "text", e instanceof Link.Said ? e.getMessage() : "Brak połączenia z komputerem");
        }
      });
    }
    @JavascriptInterface public void cancelPair() { pool.execute(link::cancelPair); }
    private void event(String type, String key, String value) {
      try { js("__octoPair", JSONObject.quote(new JSONObject().put("type", type).put(key, value).toString())); } catch (Exception ignored) { }
    }
  }

  private void outside(String url) {
    if (!url.startsWith("https://") && !url.startsWith("http://")) return;
    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
  }

  // --- mikrofon: pytamy o zgodę przy pierwszym użyciu

  private void mic(String lang) {
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { voice.listen(lang); return; }
    micLang = lang;
    requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC);
  }
  @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    if (code != MIC) return;
    String lang = micLang;
    micLang = null;
    if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED && lang != null) voice.listen(lang);
    else {
      try {
        js("__octoVoice", JSONObject.quote(new JSONObject().put("type", "error").put("text", "not-allowed").toString()));
        js("__octoVoice", JSONObject.quote("{\"type\":\"end\"}"));
      } catch (Exception ignored) { }
    }
  }

  // --- pliki z telefonu idą na komputer, a okno załącza je jak zwykłe pliki

  private void files(int id) {
    if (filesId >= 0) reply(filesId, true, "[]");
    filesId = id;
    Intent i = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
    try { startActivityForResult(Intent.createChooser(i, null), FILES); } catch (Exception e) { reply(id, true, "[]"); filesId = -1; }
  }
  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code != FILES) return;
    int id = filesId;
    filesId = -1;
    if (id < 0) return;
    final java.util.List<Uri> picked = new java.util.ArrayList<>();
    if (result == RESULT_OK && data != null) {
      if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) picked.add(data.getClipData().getItemAt(k).getUri());
      else if (data.getData() != null) picked.add(data.getData());
    }
    if (picked.isEmpty()) { reply(id, true, "[]"); return; }
    js("__octoEvent", JSONObject.quote("{\"t\":\"toast\",\"v\":\"Wysyłam plik na komputer…\"}"));
    pool.execute(() -> {
      JSONArray out = new JSONArray();
      for (Uri u : picked) {
        try (InputStream in = getContentResolver().openInputStream(u)) {
          if (in != null) out.put(link.upload(name(u), in));
        } catch (Exception e) { Log.w(TAG, "Plik: " + e); }
      }
      reply(id, true, out.toString());
    });
  }
  private String name(Uri u) {
    try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
      if (c != null && c.moveToFirst()) { String n = c.getString(0); if (n != null && !n.isEmpty()) return n; }
    } catch (Exception ignored) { }
    String last = u.getLastPathSegment();
    return last == null ? "plik" : last;
  }

  // --- cykl życia

  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() {
    web.evaluateJavascript("window.__octoBack?window.__octoBack():false", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
  }
  @Override protected void onResume() {
    super.onResume();
    // po powrocie z tła strumień mógł zgasnąć, a świeży daje pełny stan
    if (link.paired() && web.getUrl() != null && web.getUrl().startsWith(ORIGIN + "/") && !web.getUrl().contains("pair.html") && (stream == null || !stream.isAlive())) startStream();
  }
  @Override protected void onDestroy() {
    gone = true;
    stopStream();
    voice.destroy();
    pool.shutdownNow();
    web.destroy();
    super.onDestroy();
  }
}
