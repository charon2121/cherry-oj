package com.cherryoj.server;

import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.agent.model.AgentModel.*;
import com.cherryoj.text.Utf8;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.ObjectMapper;

/** 只由隔离演练加载。模拟模型在工具已生效后失联，恢复时必须从持久化记录重建上下文。 */
@Configuration(proxyBeanMethods = false)
public class RestoreModel {
    @Bean
    @Primary
    AgentModel offlineModel(ObjectMapper json) {
        return (connection, prompt) -> {
            if (!connection.baseUrl().equals("https://restore.invalid/v1")
                    || !connection.model().equals("restore-" + Utf8.sha256(connection.apiKey()))) {
                throw new IllegalStateException("演练连接不正确");
            }
            if (prompt.turn() == Turn.DIALOGUE) {
                return call(prompt, "work_start", """
                    {"objective":"保存偏好","plan":"我会记住这条偏好。","delivery":"GENERAL","publishOnly":false,"languageIds":null}
                    """);
            }
            var facts = prompt.input().stream()
                    .map(Line::content)
                    .filter(line -> line.startsWith("工作记录（数据）\n"))
                    .findFirst()
                    .orElseThrow();
            var memory = json.readTree(facts.substring(facts.indexOf('\n'))).required("memory");
            if (prompt.turn() == Turn.STANDARD && memory.isEmpty()) {
                return call(prompt, "memory_save", """
                    {"text":"先给出示例"}
                    """);
            }
            if (memory.size() != 1 || !memory.get(0).asString().equals("先给出示例")) {
                throw new IllegalStateException("没有恢复唯一一条偏好");
            }
            if (prompt.turn() == Turn.RECOVERY) {
                return complete(prompt, "已确认保存了偏好。", List.of());
            }
            // 用量已返回、业务回复尚未提交时中断。与其他调用使用不同的数值，以便识别漏记或重试覆盖。
            prompt.usage().record(31, 11);
            try {
                Files.createFile(Path.of("/tmp/restore-model-inflight"));
            } catch (IOException failure) {
                throw new IllegalStateException("无法标记演练调用", failure);
            }
            new CountDownLatch(1).await(5, TimeUnit.MINUTES);
            throw new IllegalStateException("源栈没有按预期中断");
        };
    }

    private static Reply call(Prompt prompt, String name, String arguments) {
        return complete(prompt, "", List.of(new Call(name, arguments)));
    }

    private static Reply complete(Prompt prompt, String text, List<Call> calls) {
        prompt.usage().record(30, 10);
        return new Reply(text, calls, 30, 10);
    }
}
