import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.prefs.Preferences;
import javax.swing.text.Document;
import org.netbeans.modules.editor.indent.spi.CodeStylePreferences;
import org.netbeans.spi.queries.FileEncodingQueryImplementation;
import org.openide.filesystems.FileObject;
import org.openide.filesystems.FileUtil;
import org.openide.loaders.DataObject;
import com.welovecoding.netbeans.plugin.editorconfig.listener.EditorConfigProcessor;

public class EditorProbe {
    public static class HeadlessPreferences implements CodeStylePreferences.Provider {
        public Preferences forFile(FileObject file, String mimeType) {
            return Preferences.userRoot().node("probe");
        }

        public Preferences forDocument(Document document, String mimeType) {
            return Preferences.userRoot().node("probe");
        }
    }

    public static class HeadlessEncoding extends FileEncodingQueryImplementation {
        public Charset getEncoding(FileObject file) {
            return StandardCharsets.UTF_8;
        }
    }

    private static void probe(String id, String rules, String contents) throws Exception {
        Path dir = Files.createDirectory(Path.of(id)).toAbsolutePath();
        Files.writeString(dir.resolve(".editorconfig"), "root = true\n[*]\n" + rules);
        Path path = dir.resolve("example.txt");
        Files.writeString(path, contents);
        DataObject data = DataObject.find(FileUtil.toFileObject(path.toFile()));
        EditorConfigProcessor.getInstance().applyEditorConfigRules(data);
        System.out.println(id + "\t" + Base64.getEncoder().encodeToString(Files.readAllBytes(path)));
    }

    public static void main(String[] args) throws Exception {
        probe("missing_newline", "insert_final_newline = true\n", "text");
        probe("existing_lf", "insert_final_newline = true\n", "text\n");
        probe("existing_crlf", "insert_final_newline = true\n", "text\r\n");
        probe("no_rule", "", "text");
        System.exit(0);
    }
}
