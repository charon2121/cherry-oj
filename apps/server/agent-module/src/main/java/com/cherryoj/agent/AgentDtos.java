package com.cherryoj.agent;

import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentEventType;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentTriggerKind;
import com.cherryoj.json.ClosedRequest;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Instant;
import java.util.List;

public final class AgentDtos {
    private AgentDtos() {}

    public record Tool(String name, String label, String group, String description, boolean approval) {}

    public record Config(
            boolean enabled,
            boolean tasksEnabled,
            String baseUrl,
            String model,
            boolean hasApiKey,
            long version,
            boolean sandboxEnabled,
            List<Tool> tools) {}

    public record ConfigUpdate(
            String baseUrl,
            String model,

            @JsonProperty(access = JsonProperty.Access.WRITE_ONLY, required = true)
            String apiKey,

            @JsonProperty(required = true) long version)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "ConfigUpdate[version=" + version + "]";
        }
    }

    public record Bot(
            String id,
            String conversationId,
            String name,
            AgentAvatar avatar,
            String avatarFileId,
            String instructions,
            List<String> tools,
            boolean memoryEnabled,
            int maxSteps,
            int tokenBudget,
            long version,
            Instant updatedAt) {}

    public record BotRequest(
            String name,
            AgentAvatar avatar,
            @JsonProperty(required = true) String avatarFileId,
            String instructions,
            List<String> tools,
            @JsonProperty(required = true) boolean memoryEnabled,
            int maxSteps,
            int tokenBudget)
            implements ClosedRequest {}

    public record BotUpdate(
            String name,
            AgentAvatar avatar,
            @JsonProperty(required = true) String avatarFileId,
            String instructions,
            List<String> tools,
            @JsonProperty(required = true) boolean memoryEnabled,
            int maxSteps,
            int tokenBudget,
            @JsonProperty(required = true) long version)
            implements ClosedRequest {
        public BotRequest request() {
            return new BotRequest(
                    name, avatar, avatarFileId, instructions, tools, memoryEnabled, maxSteps, tokenBudget);
        }
    }

    public record Conversation(
            String id,
            String botId,
            long revision,
            Instant updatedAt,
            boolean active,
            boolean needsApproval,
            String lastMessage,
            Instant lastMessageAt,
            long unreadCount) {}

    public record ReadRequest(@JsonProperty(required = true) long sequence) implements ClosedRequest {}

    public record Memory(String id, String text, long version, Instant updatedAt) {}

    public record MemoryRequest(String text) implements ClosedRequest {}

    public record MemoryUpdate(
            String text, @JsonProperty(required = true) long version) implements ClosedRequest {}

    public record MessageRequest(String clientMessageId, String text, String artifactId) implements ClosedRequest {}

    public record Message(
            String id,
            long sequence,
            AgentRole role,
            String text,
            String clientMessageId,
            String artifactId,
            String runId,
            Instant createdAt) {}

    public record Run(
            String id,
            String parentId,
            String objective,
            AgentRunStatus status,
            int steps,
            int inputTokens,
            int outputTokens,
            Instant createdAt,
            Instant updatedAt) {}

    public record Action(
            String id,
            String runId,
            String tool,
            AgentActionStatus status,
            String summary,
            String digest,
            Boolean approved,
            Instant decidedAt,
            String problemId,
            String jobId,
            int attemptNo,
            Instant createdAt,
            Instant updatedAt) {}

    public record ActionDetail(Action action, String arguments, String result, String baseline) {}

    public record Decision(
            String digest, @JsonProperty(required = true) boolean approve) implements ClosedRequest {}

    public record Artifact(String id, String runId, String title, Instant createdAt) {}

    public record ArtifactDetail(Artifact artifact, String content) {}

    public record TriggerRequest(
            AgentTriggerKind kind,
            String instruction,
            @JsonProperty(required = true) Instant dueAt) implements ClosedRequest {}

    public record Trigger(
            String id,
            AgentTriggerKind kind,
            String instruction,
            Instant dueAt,
            Instant lastFiredAt,
            Instant createdAt) {}

    public record Detail(
            Conversation conversation,
            List<Message> messages,
            boolean hasEarlier,
            List<Run> runs,
            List<Action> actions,
            List<Artifact> artifacts,
            List<Trigger> triggers) {}

    public record Event(AgentEventType type, String conversationId, long revision) {}
}
