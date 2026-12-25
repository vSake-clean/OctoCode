package org.json;
/** Zaślepka do testu na JVM: mały parser i zapis JSON, tyle ile używa Link. */
public class JSONObject {
  final java.util.Map<String, Object> map = new java.util.LinkedHashMap<>();
  public JSONObject() { }
  public JSONObject(String text) { int[] at = { 0 }; Object v = parse(text, at); if (!(v instanceof JSONObject)) throw new JSONException("Nie obiekt"); map.putAll(((JSONObject) v).map); }
  public JSONObject put(String k, Object v) { map.put(k, v); return this; }
  public Object opt(String k) { return map.get(k); }
  public String optString(String k) { return optString(k, ""); }
  public String optString(String k, String d) { Object v = map.get(k); return v == null ? d : String.valueOf(v); }
  public String getString(String k) { Object v = map.get(k); if (v == null) throw new JSONException("Brak " + k); return String.valueOf(v); }
  @Override public String toString() { StringBuilder s = new StringBuilder("{"); boolean first = true; for (java.util.Map.Entry<String, Object> e : map.entrySet()) { if (!first) s.append(','); first = false; s.append(quote(e.getKey())).append(':').append(write(e.getValue())); } return s.append('}').toString(); }
  static String write(Object v) { if (v == null) return "null"; if (v instanceof String) return quote((String) v); return v.toString(); }
  public static String quote(String s) { StringBuilder b = new StringBuilder("\""); for (char c : s.toCharArray()) { if (c == '"' || c == '\\') b.append('\\').append(c); else if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c); } return b.append('"').toString(); }
  static void ws(String t, int[] at) { while (at[0] < t.length() && Character.isWhitespace(t.charAt(at[0]))) at[0]++; }
  static Object parse(String t, int[] at) {
    ws(t, at); char c = t.charAt(at[0]);
    if (c == '{') { JSONObject o = new JSONObject(); at[0]++; ws(t, at); if (t.charAt(at[0]) == '}') { at[0]++; return o; }
      for (;;) { ws(t, at); String k = (String) parse(t, at); ws(t, at); at[0]++; o.map.put(k, parse(t, at)); ws(t, at); if (t.charAt(at[0]++) == '}') return o; } }
    if (c == '[') { JSONArray a = new JSONArray(); at[0]++; ws(t, at); if (t.charAt(at[0]) == ']') { at[0]++; return a; }
      for (;;) { a.put(parse(t, at)); ws(t, at); if (t.charAt(at[0]++) == ']') return a; } }
    if (c == '"') { StringBuilder s = new StringBuilder(); at[0]++; for (char x; (x = t.charAt(at[0]++)) != '"'; ) { if (x == '\\') { char e = t.charAt(at[0]++); if (e == 'u') { s.append((char) Integer.parseInt(t.substring(at[0], at[0] + 4), 16)); at[0] += 4; } else s.append(e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : e); } else s.append(x); } return s.toString(); }
    int start = at[0]; while (at[0] < t.length() && "+-0123456789.eEtruefalsn".indexOf(t.charAt(at[0])) >= 0) at[0]++;
    String w = t.substring(start, at[0]); if (w.equals("true")) return true; if (w.equals("false")) return false; if (w.equals("null")) return null;
    return w.contains(".") || w.contains("e") ? (Object) Double.parseDouble(w) : (Object) Long.parseLong(w);
  }
}
