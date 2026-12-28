import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;

class JsoupProbe {
    private static void emit(String id, String value) {
        System.out.println(id + "\t" + Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8)));
    }

    private static String serialize(String html, boolean pretty, boolean force)
            throws ReflectiveOperationException {
        Document doc = Jsoup.parseBodyFragment(html);
        Document.OutputSettings settings = doc.outputSettings().prettyPrint(pretty);
        if (force) {
            try {
                settings.getClass().getMethod("forceAllElementAsBlock", boolean.class).invoke(settings, true);
            } catch (NoSuchMethodException ignored) {
                // The option did not exist in the base or the left parent.
            }
        }
        return doc.body().html();
    }

    public static void main(String[] args) throws Exception {
        String nested = "<pre><b><i>a   b</i></b></pre>";
        String shallow = "<pre><b>a   b</b></pre>";
        emit("nested_pre_default", serialize(nested, true, false));
        emit("nested_pre_forced", serialize(nested, true, true));
        emit("shallow_pre_default", serialize(shallow, true, false));
        emit("nested_pre_compact", serialize(nested, false, true));
        emit("inline_ins_default", serialize("<ins>x</ins>", true, false));
        emit("tail_forced", serialize("<p><b>x</b>y</p>", true, true));
        emit("simple_default", serialize("<p>x</p>", true, false));
    }
}
