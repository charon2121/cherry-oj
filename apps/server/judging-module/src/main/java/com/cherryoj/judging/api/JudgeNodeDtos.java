package com.cherryoj.judging.api;

import com.cherryoj.contract.States;
import com.cherryoj.contract.judging.JudgingDtos;
import com.cherryoj.json.ClosedRequest;
import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.constraints.*;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** 字段与共享 fixture 以 contracts/judge-node.schema.json 为准。节点声明身份与运行容量，没有环境指纹。 */
public final class JudgeNodeDtos {
    private JudgeNodeDtos() {}

    public static final String NODE_ID = "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$";

    public record Registration(
            @NotBlank @Pattern(regexp = NODE_ID) String nodeId,

            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String sessionId,

            @NotBlank @Size(max = 512) String endpoint,

            @NotNull @Size(min = 1, max = 32)
            List<@NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String> languages,

            @Min(1) @Max(256) int parallelism,
            @Min(1) @Max(1024) int queueSize,
            @Positive long clockRatio) {
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static Registration fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 7) throw new IllegalArgumentException("Invalid node registration");
            return new Registration(
                    JudgingDtos.text(body.required("nodeId")),
                    JudgingDtos.text(body.required("sessionId")),
                    JudgingDtos.text(body.required("endpoint")),
                    JudgingDtos.stringValues(body.required("languages")),
                    Math.toIntExact(JudgingDtos.integer(body.required("parallelism"))),
                    Math.toIntExact(JudgingDtos.integer(body.required("queueSize"))),
                    JudgingDtos.integer(body.required("clockRatio")));
        }
    }

    public record Heartbeat(
            @NotBlank @Pattern(regexp = NODE_ID) String nodeId,

            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String sessionId)
            implements ClosedRequest {}

    public record Lease(String nodeId, long leaseDurationNs) {}
    /** 管理端看到的节点状态：不含访问地址与会话号，它们是节点协议的内部事实。 */
    public record NodeStatus(String nodeId, List<String> languages, boolean online, java.time.Instant lastSeenAt) {}

    public record NodeStatusList(List<NodeStatus> items) {}
}
