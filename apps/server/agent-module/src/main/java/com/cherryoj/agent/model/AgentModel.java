package com.cherryoj.agent.model;

import java.util.List;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;

public interface AgentModel {
    record Line(String role, String content) {}

    record Function(String name, String description, JsonNode parameters) {}

    record Prompt(String instructions, List<Line> input, List<Function> tools, int outputLimit) {}

    record Call(String name, String arguments) {}

    record Reply(String text, List<Call> calls, int inputTokens, int outputTokens) {}

    String name();

    Reply respond(Prompt prompt, Consumer<String> delta) throws InterruptedException;
}
