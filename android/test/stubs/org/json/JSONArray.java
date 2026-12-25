package org.json;
/** Zaślepka do testu na JVM. */
public class JSONArray {
  final java.util.List<Object> list = new java.util.ArrayList<>();
  public JSONArray put(Object v) { list.add(v); return this; }
  public int length() { return list.size(); }
  public Object get(int i) { return list.get(i); }
  @Override public String toString() { StringBuilder s = new StringBuilder("["); for (int i = 0; i < list.size(); i++) { if (i > 0) s.append(','); s.append(JSONObject.write(list.get(i))); } return s.append(']').toString(); }
}
