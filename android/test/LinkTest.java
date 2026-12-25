package pl.octocode.telefon;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;

import javax.net.ssl.HttpsURLConnection;

/** Kod sieciowy aplikacji uruchomiony na JVM przeciwko prawdziwemu serwerowi z komputera. Wypisuje wynik każdego kroku. */
public class LinkTest {
  static void say(String s) { System.out.println(s); System.out.flush(); }
  public static void main(String[] args) throws Exception {
    int port = Integer.parseInt(args[0]);
    Link link = new Link(new android.content.Context());
    link.extra.add(InetAddress.getByName("127.0.0.1"));
    link.discoveryPort = port;
    say("CODEFORMULA " + Link.code("ABCDEF", "1234"));
    link.discover(1500, null, pc -> say("FOUND " + pc.optString("name") + " " + pc.optString("host") + " " + pc.optString("port") + " " + pc.optString("fp")));
    link.pair("127.0.0.1", port, "Testowy telefon", (code, name) -> say("CODE " + code + " " + name));
    say("PAIRED " + link.paired() + " " + link.prefs.getString("fp", "") + " " + link.name());
    say("ACTION " + link.post("/api/action", "{\"action\":\"send\",\"text\":\"z javy\"}").status);
    Link.Reply index = link.get("/");
    say("INDEX " + index.status + " " + new String(index.body, StandardCharsets.UTF_8).contains("phone.js"));
    say("ESCAPE " + link.get("/assets/%2e%2e/%2e%2e/remote.cjs").status);
    say("UPLOAD " + link.upload("zdjęcie z telefonu.png", new ByteArrayInputStream("PNG!".getBytes(StandardCharsets.UTF_8))));
    HttpsURLConnection c = link.open("/api/events");
    BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
    say("EVENT " + in.readLine());
    c.disconnect();
    try {
      link.pair("127.0.0.1", port, "Drugi", (code, name) -> say("CODE2 " + code));
      say("DENIED false");
    } catch (Link.Said e) { say("DENIED " + e.getMessage()); }
    String fp = link.prefs.getString("fp", "");
    link.prefs.edit().putString("fp", "00" + fp.substring(2)).apply();
    try { link.get("/api/hello"); say("PIN accepted"); } catch (java.io.IOException e) { say("PIN refused"); }
    link.prefs.edit().putString("fp", fp).apply();
    say("DONE");
  }
}
