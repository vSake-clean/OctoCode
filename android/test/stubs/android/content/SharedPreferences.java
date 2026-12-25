package android.content;
/** Zaślepka do testu na JVM: pamięć zamiast pliku. */
public class SharedPreferences {
  final java.util.Map<String, Object> map = new java.util.HashMap<>();
  public String getString(String k, String d) { Object v = map.get(k); return v instanceof String ? (String) v : d; }
  public int getInt(String k, int d) { Object v = map.get(k); return v instanceof Integer ? (Integer) v : d; }
  public Editor edit() { return new Editor(); }
  public class Editor {
    final java.util.Map<String, Object> next = new java.util.HashMap<>(); boolean clear;
    public Editor putString(String k, String v) { next.put(k, v); return this; }
    public Editor putInt(String k, int v) { next.put(k, v); return this; }
    public Editor clear() { clear = true; return this; }
    public void apply() { if (clear) map.clear(); map.putAll(next); }
  }
}
