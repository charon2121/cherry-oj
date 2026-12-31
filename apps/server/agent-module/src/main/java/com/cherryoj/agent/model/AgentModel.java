package com.cherryoj.agent.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.util.List;
import tools.jackson.databind.JsonNode;

public interface AgentModel {
    record Connection(
            String baseUrl, String model, @JsonIgnore String apiKey) {
        @Override
        public String toString() {
            return "Connection[redacted]";
        }
    }

    record Line(String role, String content) {}

    record Function(String name, String description, JsonNode parameters) {}

    enum Turn {
        DIALOGUE,
        COORDINATION,
        AUTHORING,
        RECOVERY,
        STANDARD
    }

    /** 客户端收到有效用量就同步登记，不能等工具参数校验或对话处理成功。 */
    @FunctionalInterface
    interface Usage {
        void record(int inputTokens, int outputTokens);
    }

    record Prompt(
            String instructions,
            List<Line> input,
            List<Function> tools,
            int outputLimit,
            Turn turn,
            @JsonIgnore Usage usage) {}

    record Call(String name, String arguments) {}

    record Reply(String text, List<Call> calls, int inputTokens, int outputTokens) {}

    Reply respond(Connection connection, Prompt prompt) throws InterruptedException;
}
