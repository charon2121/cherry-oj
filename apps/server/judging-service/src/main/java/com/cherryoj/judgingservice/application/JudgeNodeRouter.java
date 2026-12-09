package com.cherryoj.judgingservice.application;

import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Node;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 判题节点路由器：在所有在线且声明了目标语言的节点中按最少在途与轮询分发流量，
 * 对近期失败的节点做短时冷却避让，并在多节点下让自测优先避开正在执行正式判题的节点。
 */
@Service
public class JudgeNodeRouter {
    static final Duration DEFAULT_FAILURE_COOLDOWN = Duration.ofSeconds(15);

    private final JudgeNodeRepository nodes;
    private final Clock clock;
    private final Duration failureCooldown;
    private final ConcurrentHashMap<String, NodeLoad> loads = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Instant> cooldownUntil = new ConcurrentHashMap<>();
    private final AtomicInteger cursor = new AtomicInteger();

    @Autowired
    public JudgeNodeRouter(JudgeNodeRepository nodes, Clock clock) {
        this(nodes, clock, DEFAULT_FAILURE_COOLDOWN);
    }

    public JudgeNodeRouter(JudgeNodeRepository nodes, Clock clock, Duration failureCooldown) {
        if (failureCooldown == null || failureCooldown.isNegative()) {
            throw new IllegalArgumentException("failureCooldown must be non-negative");
        }
        this.nodes = nodes;
        this.clock = clock;
        this.failureCooldown = failureCooldown;
    }

    public enum Workload {
        FORMAL,
        TRIAL,
        CALIBRATION
    }

    public Lease acquire(String languageId, Workload workload) {
        return acquire(languageId, workload, Set.of());
    }

    public boolean hasOnline(String languageId) {
        return !nodes.online(languageId, LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC))
                .isEmpty();
    }

    /**
     * 选择一个在线且声明了该语言的节点并占用在途计数；无在线节点时返回 null。
     * 调用方必须通过 try-with-resources 关闭返回的 Lease 以释放在途计数。
     */
    public Lease acquire(String languageId, Workload workload, Set<String> excludedNodeIds) {
        Instant now = clock.instant();
        List<Node> online = nodes.online(languageId, LocalDateTime.ofInstant(now, ZoneOffset.UTC));
        if (online.isEmpty()) return null;

        Set<String> excluded = excludedNodeIds == null ? Set.of() : excludedNodeIds;
        List<Node> candidates = selectCandidates(online, excluded, now);
        Node chosen = pickLeastLoaded(candidates, workload);
        NodeLoad load = loadOf(chosen.nodeId());
        load.acquire(workload);
        return new Lease(chosen, workload, load);
    }

    private List<Node> selectCandidates(List<Node> online, Set<String> excluded, Instant now) {
        List<Node> healthy = online.stream()
                .filter(node -> !excluded.contains(node.nodeId()) && !inCooldown(node.nodeId(), now))
                .toList();
        if (!healthy.isEmpty()) return healthy;

        List<Node> notExcluded = online.stream()
                .filter(node -> !excluded.contains(node.nodeId()))
                .toList();
        if (!notExcluded.isEmpty()) return notExcluded;

        return online;
    }

    private Node pickLeastLoaded(List<Node> candidates, Workload workload) {
        int size = candidates.size();
        int start = Math.floorMod(cursor.getAndIncrement(), size);
        Node best = null;
        int bestFormalPenalty = Integer.MAX_VALUE;
        int bestTotal = Integer.MAX_VALUE;
        for (int offset = 0; offset < size; offset++) {
            Node candidate = candidates.get((start + offset) % size);
            NodeLoad load = loads.get(candidate.nodeId());
            int formal = load == null ? 0 : load.formal.get();
            int total = load == null ? 0 : load.total();
            // 自测优先避开正在执行正式判题的节点，减少多节点场景下的互相挤占。
            int formalPenalty = workload == Workload.TRIAL && formal > 0 ? 1 : 0;
            if (formalPenalty < bestFormalPenalty || (formalPenalty == bestFormalPenalty && total < bestTotal)) {
                best = candidate;
                bestFormalPenalty = formalPenalty;
                bestTotal = total;
            }
        }
        return best;
    }

    private boolean inCooldown(String nodeId, Instant now) {
        Instant until = cooldownUntil.get(nodeId);
        if (until == null) return false;
        if (!now.isBefore(until)) {
            cooldownUntil.remove(nodeId, until);
            return false;
        }
        return true;
    }

    private NodeLoad loadOf(String nodeId) {
        return loads.computeIfAbsent(nodeId, ignored -> new NodeLoad());
    }

    private void recordFailure(String nodeId) {
        if (failureCooldown.isZero()) return;
        cooldownUntil.put(nodeId, clock.instant().plus(failureCooldown));
    }

    private void recordSuccess(String nodeId) {
        cooldownUntil.remove(nodeId);
    }

    private static final class NodeLoad {
        final AtomicInteger formal = new AtomicInteger();
        final AtomicInteger other = new AtomicInteger();

        void acquire(Workload workload) {
            if (workload == Workload.FORMAL) {
                formal.incrementAndGet();
            } else {
                other.incrementAndGet();
            }
        }

        void release(Workload workload) {
            if (workload == Workload.FORMAL) {
                formal.decrementAndGet();
            } else {
                other.decrementAndGet();
            }
        }

        int total() {
            return formal.get() + other.get();
        }
    }

    public final class Lease implements AutoCloseable {
        private final Node node;
        private final Workload workload;
        private final NodeLoad load;
        private final AtomicBoolean released = new AtomicBoolean();

        private Lease(Node node, Workload workload, NodeLoad load) {
            this.node = node;
            this.workload = workload;
            this.load = load;
        }

        public Node node() {
            return node;
        }

        public void markFailed() {
            recordFailure(node.nodeId());
        }

        public void markSucceeded() {
            recordSuccess(node.nodeId());
        }

        @Override
        public void close() {
            if (released.compareAndSet(false, true)) {
                load.release(workload);
            }
        }
    }
}
