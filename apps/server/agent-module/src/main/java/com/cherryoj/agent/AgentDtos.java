package com.cherryoj.agent;

import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.AgentEventType;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentScope;
import com.cherryoj.contract.States.AgentTriggerKind;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.judging.VerificationCounts;
import com.cherryoj.json.ClosedRequest;
import com.cherryoj.json.OmittableString;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.Min;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.annotation.JsonDeserialize;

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
            List<Tool> tools,
            String defaultConnectionId,
            List<Connection> connections) {}

    public record Connection(
            String id, String name, String baseUrl, String model, boolean hasApiKey, boolean available) {}

    public record Version(
            @JsonProperty(required = true) @Min(0) long version) implements ClosedRequest {}

    public record ConnectionRequest(
            @JsonProperty(required = true) String name,
            @JsonProperty(required = true) String baseUrl,
            @JsonProperty(required = true) String model,

            @JsonProperty(access = JsonProperty.Access.WRITE_ONLY, required = true)
            String apiKey,

            @JsonProperty(required = true) long version,
            @JsonDeserialize(using = OmittableString.class) String reuseFromId)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "ConnectionRequest[version=" + version + "]";
        }
    }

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
            String connectionId,
            AgentAutonomy autonomy,
            AgentScope scope,
            String instructions,
            List<String> tools,
            boolean memoryEnabled,
            int maxSteps,
            int tokenBudget,
            long version,
            Instant updatedAt,
            boolean enabled) {}

    public record BotEnabled(
            @JsonProperty(required = true) @Min(0) long version,
            @JsonProperty(required = true) boolean enabled) implements ClosedRequest {}

    public record BotCopy(
            @JsonProperty(required = true) @Min(0) long version,
            @JsonProperty(required = true) String name) implements ClosedRequest {}

    public record BotRequest(
            String name,
            AgentAvatar avatar,
            @JsonProperty(required = true) String avatarFileId,
            String connectionId,
            AgentAutonomy autonomy,
            AgentScope scope,
            String instructions,
            List<String> tools,
            @JsonProperty(required = true) boolean memoryEnabled,
            int maxSteps,
            int tokenBudget)
            implements ClosedRequest {
        public BotRequest {
            if (autonomy == null) autonomy = AgentAutonomy.COPILOT;
            if (scope == null) scope = AgentScope.PRIVATE;
        }
    }

    public record BotUpdate(
            String name,
            AgentAvatar avatar,
            @JsonProperty(required = true) String avatarFileId,
            String connectionId,
            AgentAutonomy autonomy,
            AgentScope scope,
            String instructions,
            List<String> tools,
            @JsonProperty(required = true) boolean memoryEnabled,
            int maxSteps,
            int tokenBudget,
            @JsonProperty(required = true) long version)
            implements ClosedRequest {
        public BotUpdate {
            if (autonomy == null) autonomy = AgentAutonomy.COPILOT;
            if (scope == null) scope = AgentScope.PRIVATE;
        }

        public BotRequest request() {
            return new BotRequest(
                    name,
                    avatar,
                    avatarFileId,
                    connectionId,
                    autonomy,
                    scope,
                    instructions,
                    tools,
                    memoryEnabled,
                    maxSteps,
                    tokenBudget);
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

    public record DriverVerification(
            AgentDriverStatus status,
            int attempts,
            int passed,
            int total,
            String reason,
            @JsonInclude(JsonInclude.Include.NON_NULL) VerificationCounts edge,
            @JsonInclude(JsonInclude.Include.NON_NULL) VerificationCounts formal) {
        public DriverVerification(AgentDriverStatus status, int attempts, int passed, int total, String reason) {
            this(status, attempts, passed, total, reason, null, null);
        }
    }

    public record VerificationCoverage(
            int originalTotal,
            List<Integer> originalOrdinals,
            List<Integer> changedOrdinals,
            Map<String, Integer> verdictCounts,
            int unchangedRounds,
            boolean fullBatch) {}

    public record Waiting(String reason, Instant deadline) {}

    public record VerificationResult(
            String runId,
            VerificationKind kind,
            VerificationTarget target,
            boolean passed,
            boolean stale,
            VerificationCounts counts,
            List<Integer> failedOrdinals,
            String reason,
            @JsonInclude(JsonInclude.Include.NON_NULL) VerificationCoverage coverage) {
        public VerificationResult(
                String runId,
                VerificationKind kind,
                VerificationTarget target,
                boolean passed,
                boolean stale,
                VerificationCounts counts,
                List<Integer> failedOrdinals,
                String reason) {
            this(runId, kind, target, passed, stale, counts, failedOrdinals, reason, null);
        }

        public VerificationResult withCoverage(VerificationCoverage coverage) {
            return new VerificationResult(runId, kind, target, passed, stale, counts, failedOrdinals, reason, coverage);
        }
    }

    public record WorkspaceLanguage(
            String languageId,
            String displayName,
            boolean configured,
            boolean limitsReady,
            boolean online,
            boolean ready,
            String reason,
            @JsonInclude(JsonInclude.Include.NON_NULL) DriverVerification driverVerification) {}

    public record Workspace(
            long version,
            String plan,
            List<String> requirements,
            String progress,
            AgentDelivery delivery,
            String problemId,
            int testcaseCount,
            boolean limitsReady,
            boolean ready,
            boolean published,
            Instant checkedAt,
            List<String> targetLanguageIds,
            List<WorkspaceLanguage> languages,
            @JsonInclude(JsonInclude.Include.NON_NULL) VerificationResult dataVerification,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Long> sourceSequences,
            @JsonInclude(JsonInclude.Include.NON_NULL) Waiting waiting) {
        static Workspace start(
                long version, String plan, AgentDelivery goal, List<String> targets, List<Long> sources) {
            return new Workspace(
                    version, plan, List.of(), "", goal, null, 0, false, false, false, null, targets, List.of(), null,
                    sources, null);
        }

        Workspace revise(String change, boolean publishOnly, List<String> targets, List<Long> sources) {
            var revised = new java.util.ArrayList<>(requirements);
            revised.add(change);
            // 新修订不沿用旧验证轮次、等待或未复核的语言范围。
            boolean same = java.util.Objects.equals(targets, targetLanguageIds)
                    && languages.stream().noneMatch(l -> l.driverVerification() != null);
            return new Workspace(
                    version + 1,
                    plan,
                    List.copyOf(revised),
                    "正在按补充要求调整计划",
                    publishOnly ? AgentDelivery.PUBLISHED : delivery,
                    problemId,
                    testcaseCount,
                    same && limitsReady,
                    same && ready,
                    published,
                    same ? checkedAt : null,
                    targets,
                    same ? languages : List.of(),
                    null,
                    sources,
                    null);
        }

        Workspace progress(String revisedPlan, String detail) {
            return new Workspace(
                    version + 1,
                    revisedPlan,
                    requirements,
                    detail,
                    delivery,
                    problemId,
                    testcaseCount,
                    limitsReady,
                    ready,
                    published,
                    checkedAt,
                    targetLanguageIds,
                    languages,
                    dataVerification,
                    sourceSequences,
                    waiting);
        }

        Workspace recorded(
                AgentDelivery goal, String target, List<String> targets, String detail, VerificationResult proof) {
            return new Workspace(
                    version + 1,
                    plan,
                    requirements,
                    detail,
                    goal,
                    target,
                    0,
                    false,
                    false,
                    false,
                    null,
                    targets,
                    List.of(),
                    proof,
                    sourceSequences,
                    waiting);
        }

        Workspace inspected(
                ProblemDelivery.Evidence evidence,
                String detail,
                List<String> targets,
                VerificationResult proof,
                Instant now) {
            return new Workspace(
                    version + 1,
                    plan,
                    requirements,
                    detail,
                    delivery,
                    problemId,
                    evidence.testcaseCount(),
                    evidence.limitsReady(),
                    evidence.ready(),
                    evidence.published(),
                    now,
                    targets,
                    evidence.languages(),
                    proof,
                    sourceSequences,
                    waiting);
        }

        public Workspace withWaiting(Waiting value) {
            return new Workspace(
                    version + 1,
                    plan,
                    requirements,
                    progress,
                    delivery,
                    problemId,
                    testcaseCount,
                    limitsReady,
                    ready,
                    published,
                    value == null ? null : checkedAt,
                    targetLanguageIds,
                    languages,
                    dataVerification,
                    sourceSequences,
                    value);
        }

        public Workspace(
                long version,
                String plan,
                List<String> requirements,
                String progress,
                AgentDelivery delivery,
                String problemId,
                int testcaseCount,
                boolean limitsReady,
                boolean ready,
                boolean published,
                Instant checkedAt,
                List<String> targetLanguageIds,
                List<WorkspaceLanguage> languages,
                VerificationResult dataVerification) {
            this(
                    version,
                    plan,
                    requirements,
                    progress,
                    delivery,
                    problemId,
                    testcaseCount,
                    limitsReady,
                    ready,
                    published,
                    checkedAt,
                    targetLanguageIds,
                    languages,
                    dataVerification,
                    List.of(),
                    null);
        }

        public Workspace(
                long version,
                String plan,
                List<String> requirements,
                String progress,
                AgentDelivery delivery,
                String problemId,
                int testcaseCount,
                boolean limitsReady,
                boolean ready,
                boolean published,
                Instant checkedAt,
                List<String> targetLanguageIds,
                List<WorkspaceLanguage> languages) {
            this(
                    version,
                    plan,
                    requirements,
                    progress,
                    delivery,
                    problemId,
                    testcaseCount,
                    limitsReady,
                    ready,
                    published,
                    checkedAt,
                    targetLanguageIds,
                    languages,
                    null);
        }

        public Workspace {
            sourceSequences = sourceSequences == null ? List.of() : List.copyOf(sourceSequences);
            if (targetLanguageIds != null) targetLanguageIds = List.copyOf(targetLanguageIds);
            // 升级前已完成的工作不补造语言检查记录。
            languages = languages == null ? List.of() : List.copyOf(languages);
        }
    }

    public record Run(
            String id,
            String parentId,
            String objective,
            AgentRunStatus status,
            int steps,
            int inputTokens,
            int outputTokens,
            Instant createdAt,
            Instant updatedAt,
            @JsonInclude(JsonInclude.Include.NON_NULL) Workspace workspace) {}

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

    public record Edit(List<String> fields, long version, boolean reverted) {}

    public record ActionDetail(Action action, String arguments, String result, String baseline, Edit edit) {}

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
