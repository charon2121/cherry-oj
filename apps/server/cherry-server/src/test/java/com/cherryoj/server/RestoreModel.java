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
                return call("work_start", """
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
                return call("memory_save", """
                    {"text":"先给出示例"}
                    """);
            }
            if (memory.size() != 1 || !memory.get(0).asString().equals("先给出示例")) {
                throw new IllegalStateException("没有恢复唯一一条偏好");
            }
            if (prompt.turn() == Turn.RECOVERY) {
                return new Reply("已确认保存了偏好。", List.of(), 30, 10);
            }
            // 只有实际进入模型调用，演练才能中断进程，避免把尚未领取的任务当作执行中。
            try {
                Files.createFile(Path.of("/tmp/restore-model-inflight"));
            } catch (IOException failure) {
                throw new IllegalStateException("无法标记演练调用", failure);
            }
            new CountDownLatch(1).await(5, TimeUnit.MINUTES);
            throw new IllegalStateException("源栈没有按预期中断");
        };
    }

    private static Reply call(String name, String arguments) {
        return new Reply("", List.of(new Call(name, arguments)), 30, 10);
    }
}
