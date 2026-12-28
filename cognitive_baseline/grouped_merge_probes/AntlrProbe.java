import java.util.Set;
import org.antlr.v4.codegen.target.Python2Target;
import org.antlr.v4.codegen.target.Python3Target;

class AntlrProbe {
    private static void show(Set<String> reserved) {
        for (String word : new String[]{"del", "return", "class", "ordinary_identifier"}) {
            System.out.println(reserved.contains(word));
        }
    }

    public static void main(String[] args) {
        show(new Python2Target(null).getBadWords());
        show(new Python3Target(null).getBadWords());
    }
}
