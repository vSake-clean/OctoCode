package pl.octocode.telefon;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Mikrofon i głos telefonu. Rozpoznawanie mowy daje systemowa usługa (zwykle Google), czytanie systemowy syntezator.
 * Zdarzenia mają te same nazwy co w Web Speech API, więc okno obsługuje telefon i przeglądarkę jednym kodem.
 * Wszystkie metody wołamy w wątku interfejsu.
 */
final class Voice implements RecognitionListener {
  interface Out { void send(JSONObject event); }
  private final Context context;
  private final Out out;
  private SpeechRecognizer recognizer;
  private TextToSpeech tts;
  private boolean ready, listening;
  private int queued, serial;
  private long lastLevel;
  private final List<String[]> waiting = new ArrayList<>();

  Voice(Context context, Out out) { this.context = context; this.out = out; }

  private void emit(String type, String key, Object value) {
    try {
      JSONObject e = new JSONObject().put("type", type);
      if (key != null) e.put(key, value);
      out.send(e);
    } catch (Exception ignored) { }
  }

  // --- słuchanie

  void listen(String lang) {
    hush();
    if (!SpeechRecognizer.isRecognitionAvailable(context)) { emit("error", "text", "unavailable"); emit("end", null, null); return; }
    if (recognizer == null) {
      recognizer = SpeechRecognizer.createSpeechRecognizer(context);
      recognizer.setRecognitionListener(this);
    } else if (listening) recognizer.cancel();
    Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
    i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
    i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
    i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName());
    // dłuższa pauza na zastanowienie, zanim usługa uzna wypowiedź za skończoną (nie każda usługa to szanuje)
    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L);
    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
    listening = true;
    recognizer.startListening(i);
  }
  void stop() { if (recognizer != null && listening) recognizer.stopListening(); }
  void cancel() {
    if (recognizer != null && listening) recognizer.cancel();
    if (listening) { listening = false; emit("end", null, null); }
  }
  private static String first(Bundle b) {
    ArrayList<String> list = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
    return list == null || list.isEmpty() ? "" : list.get(0);
  }
  @Override public void onReadyForSpeech(Bundle params) { }
  @Override public void onBeginningOfSpeech() { }
  @Override public void onRmsChanged(float db) {
    long now = System.currentTimeMillis();
    if (now - lastLevel < 90) return;
    lastLevel = now;
    emit("level", "level", Math.max(0, Math.min(1, (db + 2) / 12)));
  }
  @Override public void onBufferReceived(byte[] buffer) { }
  @Override public void onEndOfSpeech() { }
  @Override public void onPartialResults(Bundle partial) { String t = first(partial); if (!t.isEmpty()) emit("partial", "text", t); }
  @Override public void onEvent(int type, Bundle params) { }
  @Override public void onResults(Bundle results) {
    if (!listening) return;
    listening = false;
    String t = first(results);
    if (t.isEmpty()) emit("error", "text", "no-match");
    else emit("final", "text", t);
    emit("end", null, null);
  }
  @Override public void onError(int code) {
    if (!listening) return;
    listening = false;
    emit("error", "text", reason(code));
    emit("end", null, null);
  }
  /** Kody Androida zamienione na nazwy z Web Speech API. */
  static String reason(int code) {
    switch (code) {
      case SpeechRecognizer.ERROR_NO_MATCH: return "no-match";
      case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "speech-timeout";
      case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "not-allowed";
      case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: case 10 /* ERROR_TOO_MANY_REQUESTS */: return "busy";
      case SpeechRecognizer.ERROR_AUDIO: return "audio";
      case SpeechRecognizer.ERROR_CLIENT: return "aborted";
      default: return "network"; // sieć, serwer, brak pakietu języka
    }
  }

  // --- czytanie

  void speak(String text, String lang) {
    if (tts == null) {
      tts = new TextToSpeech(context, status -> {
        ready = status == TextToSpeech.SUCCESS;
        if (!ready) { waiting.clear(); speaking(false); return; }
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
          @Override public void onStart(String id) { }
          @Override public void onDone(String id) { done(); }
          @Override public void onError(String id) { done(); }
          @Override public void onStop(String id, boolean interrupted) { done(); }
        });
        for (String[] w : waiting) say(w[0], w[1]);
        waiting.clear();
      });
    }
    if (!ready) { waiting.add(new String[] { text, lang }); speaking(true); return; }
    say(text, lang);
  }
  private void say(String text, String lang) {
    Locale l = Locale.forLanguageTag(lang);
    if (!l.equals(tts.getLanguage())) tts.setLanguage(l);
    synchronized (this) { queued++; }
    speaking(true);
    if (tts.speak(text, TextToSpeech.QUEUE_ADD, null, "o" + (++serial)) != TextToSpeech.SUCCESS) done();
  }
  private void done() {
    boolean idle;
    synchronized (this) { queued = Math.max(0, queued - 1); idle = queued == 0; }
    if (idle) speaking(false);
  }
  private void speaking(boolean on) { emit("speaking", "on", on); }
  void hush() {
    boolean was = !waiting.isEmpty();
    waiting.clear();
    if (tts != null && ready) tts.stop();
    synchronized (this) { was |= queued > 0; queued = 0; }
    if (was) speaking(false);
  }

  void destroy() {
    if (recognizer != null) { recognizer.destroy(); recognizer = null; }
    if (tts != null) { tts.shutdown(); tts = null; }
  }
}
