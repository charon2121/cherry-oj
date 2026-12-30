package com.cherryoj.judging.application;

import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.api.JudgeNodeDtos.*;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

public class JudgeNodeRegistry {
    private final JudgeNodeRepository nodes;
    private final Duration leaseDuration;
    private final Clock clock;
    private final long wallRatio;
    private final ObjectMapper json;

    public JudgeNodeRegistry(
            JudgeNodeRepository nodes,
            Duration leaseDuration,
            Clock clock,
            ObjectMapper json,
            FormalProperties formal) {
        this.wallRatio = formal.wallRatio();
        this.nodes = nodes;
        this.leaseDuration = leaseDuration;
        this.clock = clock;
        this.json = json;
    }
    /** 同一 nodeId 的新进程带着新会话注册即接替旧进程；已被接替的旧会话不能再夺回 nodeId。 */
    @Transactional
    public Lease register(Registration request) {
        validateEndpoint(request.endpoint());
        if (request.clockRatio() != wallRatio) {
            throw new JudgingApiException(FailureKind.MALFORMED, "NODE_INVALID_REQUEST", "Node clock ratio mismatch");
        }
        if (request.languages().stream().distinct().count()
                != request.languages().size()) {
            throw problem("NODE_METADATA_INVALID");
        }
        nodes.lockRegistry();
        var existing = nodes.findForUpdate(request.nodeId());
        if (existing != null
                && !existing.sessionId().equals(request.sessionId())
                && nodes.knownSession(request.nodeId(), request.sessionId())) throw problem("NODE_IDENTITY_CONFLICT");
        var now = now();
        nodes.register(request, json.writeValueAsString(request.languages()), now, now.plus(leaseDuration));
        LoggerFactory.getLogger(getClass())
                .info("judge.node.registered nodeId={} sessionId={}", request.nodeId(), request.sessionId());
        return new Lease(request.nodeId(), leaseDuration.toNanos());
    }

    @Transactional
    public Lease heartbeat(Heartbeat request) {
        // 心跳只更新已存在节点，仅锁目标 node_id 行，避免多节点心跳在全局锁上串行化。
        var node = nodes.findForUpdate(request.nodeId());
        if (node == null)
            throw new JudgingApiException(FailureKind.NOT_FOUND, "NODE_NOT_REGISTERED", "Node registration required");
        if (!node.sessionId().equals(request.sessionId())) throw problem("NODE_IDENTITY_CONFLICT");
        var now = now();
        boolean recovered = !node.leaseExpiresAt().isAfter(now);
        if (recovered) LoggerFactory.getLogger(getClass()).info("judge.node.recovered nodeId={}", node.nodeId());
        if (!nodes.heartbeat(node.nodeId(), now, now.plus(leaseDuration), recovered)) {
            throw new JudgingApiException(FailureKind.MALFORMED, "NODE_INVALID_REQUEST", "Node clock ratio mismatch");
        }
        return new Lease(node.nodeId(), leaseDuration.toNanos());
    }
    /** 租约未过期即在线；最近一次心跳（或注册）时间即 lastSeenAt。 */
    @Transactional(readOnly = true)
    public NodeStatusList status() {
        var now = now();
        return new NodeStatusList(nodes.registered().stream()
                .map(node -> new NodeStatus(
                        node.nodeId(),
                        java.util.List.of(json.readValue(node.languagesJson(), String[].class)),
                        node.clockRatio() == wallRatio && node.leaseExpiresAt().isAfter(now),
                        node.lastSeenAt().toInstant(ZoneOffset.UTC)))
                .toList());
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }

    public static void validateEndpoint(String value) {
        try {
            URI uri = URI.create(value);
            if (!java.util.Set.of("http", "https").contains(uri.getScheme())
                    || uri.getHost() == null
                    || uri.getUserInfo() != null
                    || uri.getQuery() != null
                    || uri.getFragment() != null
                    || !(uri.getPath().isEmpty() || uri.getPath().equals("/"))
                    || uri.getPort() == 0) throw problem("NODE_ENDPOINT_INVALID");
        } catch (IllegalArgumentException error) {
            throw problem("NODE_ENDPOINT_INVALID");
        }
    }

    private static JudgingApiException problem(String code) {
        return new JudgingApiException(
                FailureKind.CONFLICT, code, "Node registration conflicts with registered identity");
    }
}
