package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentScope;
import com.cherryoj.contract.States.AgentTriggerKind;
import java.time.Instant;
import java.util.List;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

public final class AgentRows {
    private AgentRows() {}

    public enum Kind {
        MODEL,
        TOOL,
        ALARM
    }

    public record ConnectionRow(
            String id, String ownerId, String name, String baseUrl, String model, byte[] encryptedKey) {
        boolean configured() {
            return encryptedKey != null;
        }
    }

    public record BotRow(
            String id,
            String conversationId,
            String ownerId,
            String name,
            AgentAvatar avatar,
            String avatarFileId,
            String connectionId,
            AgentAutonomy autonomy,
            AgentScope scope,
            String instructions,
            String tools,
            boolean memoryEnabled,
            int maxSteps,
            int tokenBudget,
            long version,
            long policyVersion,
            Instant updatedAt,
            boolean enabled) {
        Bot view(ObjectMapper json) {
            return new Bot(
                    id,
                    conversationId,
                    name,
                    avatar,
                    avatarFileId,
                    connectionId,
                    autonomy,
                    scope,
                    instructions,
                    json.readValue(tools, new TypeReference<List<String>>() {}),
                    memoryEnabled,
                    maxSteps,
                    tokenBudget,
                    version,
                    updatedAt,
                    enabled);
        }
    }

    public record Work(
            String id,
            String conversationId,
            String parentId,
            String rootId,
            long botVersion,
            String objective,
            AgentRunStatus status,
            int steps,
            int inputTokens,
            int outputTokens,
            Instant createdAt,
            Instant updatedAt,
            boolean dialogue,
            Long inputSequence,
            String workspaceJson,
            int corrections,
            String issue,
            boolean publishOnly,
            Instant revisedAt,
            boolean authoringInterrupted) {
        public boolean active() {
            return status == AgentRunStatus.READY
                    || status == AgentRunStatus.RUNNING
                    || status == AgentRunStatus.WAITING;
        }

        public Workspace workspace(ObjectMapper json) {
            return workspaceJson == null ? null : json.readValue(workspaceJson, Workspace.class);
        }

        Run view(ObjectMapper json) {
            return new Run(
                    id,
                    parentId,
                    objective,
                    status,
                    steps,
                    inputTokens,
                    outputTokens,
                    createdAt,
                    updatedAt,
                    workspace(json));
        }
    }

    public record DriverAttempt(
            String languageId, String fingerprint, AgentActionStatus status, String result, int attempts) {}

    public record Step(
            String id,
            String conversationId,
            String runId,
            Kind kind,
            String tool,
            String arguments,
            String baseline,
            String digest,
            Boolean approved,
            Instant decidedAt,
            AgentActionStatus status,
            int attemptNo,
            Instant leaseUntil,
            String summary,
            String result,
            String problemId,
            String jobId,
            Instant createdAt,
            Instant updatedAt) {
        public boolean open() {
            return status == AgentActionStatus.PENDING
                    || status == AgentActionStatus.READY
                    || status == AgentActionStatus.RUNNING
                    || status == AgentActionStatus.WAITING;
        }

        public Action action() {
            return new Action(
                    id, runId, tool, status, summary, digest, approved, decidedAt, problemId, jobId, attemptNo,
                    createdAt, updatedAt);
        }
    }

    public record Note(String id, String runId, String title, String content, Instant createdAt) {
        ArtifactDetail view() {
            return new ArtifactDetail(new Artifact(id, runId, title, createdAt), content);
        }
    }

    public record Alarm(
            String id,
            String conversationId,
            long botVersion,
            AgentTriggerKind kind,
            String instruction,
            Instant dueAt,
            Instant lastFiredAt,
            Instant createdAt) {
        Trigger view() {
            return new Trigger(id, kind, instruction, dueAt, lastFiredAt, createdAt);
        }
    }
}
