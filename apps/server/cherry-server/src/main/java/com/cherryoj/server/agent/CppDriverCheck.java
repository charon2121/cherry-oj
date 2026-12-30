package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.invalid;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;

/**
 * 仅在助手侧检查 JSON 转义丢失导致的跨行字面量。不运行代码，不代替编译和独立验题。
 * 忽略注释、续行和 C++ 原始字符串；不能确定的语法交给编译器处理。
 */
final class CppDriverCheck {
    private CppDriverCheck() {}

    static boolean broken(Problem problem) {
        return problem.codeMode() == CodeMode.CORE
                && problem.allowedLanguages().stream()
                        .anyMatch(l -> l.id().equals("cpp") && brokenLiteral(l.judgeTemplate()));
    }

    static void requireValid(boolean broken) {
        if (broken) throw invalid("C++ 驱动的字符串或字符常量被换行截断，请用 std::endl 输出换行并修正驱动。");
    }

    static boolean brokenLiteral(String source) {
        if (source == null) return false;
        String code = source.replace("\r\n", "\n").replace('\r', '\n').replace("\\\n", "");
        int n = code.length();
        for (int i = 0; i < n; i++) {
            char c = code.charAt(i);
            if (code.startsWith("//", i)) {
                i = code.indexOf('\n', i + 2);
                if (i < 0) return false;
            } else if (code.startsWith("/*", i)) {
                int end = code.indexOf("*/", i + 2);
                if (end < 0) return false;
                i = end + 1;
            } else if (code.startsWith("R\"", i)) {
                int start = code.indexOf('(', i + 2);
                if (start < 0 || start - i > 18) return false;
                String delimiter = ")" + code.substring(i + 2, start) + "\"";
                int end = code.indexOf(delimiter, start + 1);
                if (end < 0) return false;
                i = end + delimiter.length() - 1;
            } else if (c == '"' || c == '\'') {
                if (c == '\''
                        && i > 0
                        && i + 1 < n
                        && Character.digit(code.charAt(i - 1), 16) >= 0
                        && Character.digit(code.charAt(i + 1), 16) >= 0) continue;
                while (++i < n) {
                    char next = code.charAt(i);
                    if (next == '\n') return true;
                    if (next == c) break;
                    if (next == '\\') i++;
                }
            }
        }
        return false;
    }
}
