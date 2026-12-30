package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class CppDriverCheckTests {
    @ParameterizedTest
    @ValueSource(
            strings = {"cout << \"]\n\";", "std::cout << '\n';", "cout << \"x\\\"\r\n\";", "string s=\"oops\rnext\";"})
    void detectsRealLineBreakWithinLiteral(String source) {
        assertThat(CppDriverCheck.brokenLiteral(source)).isTrue();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(
            strings = {
                "cout << \"]\" << endl;\n",
                "cout << '\\n';\n",
                "cout << \"\\n\";\n",
                "string s=R\"token(row1\n\"row2\")token\";\n",
                "string s=\"row1\\\nrow2\";\n",
                "int n=1'000;\n",
                "/* don't start a \" here */\n// \"quote\nreturn 0;",
                "const char c='\"';\n"
            })
    void acceptsEscapedAndLegalMultilineForms(String source) {
        assertThat(CppDriverCheck.brokenLiteral(source)).isFalse();
    }
}
