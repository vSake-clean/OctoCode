package android.content;
/** Zaślepka do testu na JVM: tylko to, czego używa Link. */
public class Context {
  public static final int MODE_PRIVATE = 0;
  private final java.util.Map<String, SharedPreferences> all = new java.util.HashMap<>();
  public SharedPreferences getSharedPreferences(String name, int mode) { return all.computeIfAbsent(name, k -> new SharedPreferences()); }
}
