package com.cherryoj.judgingservice.application;

import com.cherryoj.judgingservice.config.JudgingProperties;
import com.cherryoj.judgingservice.formal.FormalProperties;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Candidate;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Node;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Reservation;
import com.cherryoj.judgingservice.trial.CustomRunProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Service;

/** 路由顺序由本实例决定，每次派发的容量与冷却状态由所有实例共享。 */
@Service
public class JudgeNodeRouter {
    private static final Duration FAILURE_COOLDOWN = Duration.ofSeconds(15);
    private static final Duration DISPATCH_GRACE = Duration.ofSeconds(15);

    private final JudgeNodeRepository nodes;
    private final Clock clock;
    private final JudgingProperties judging;
    private final AtomicInteger cursor = new AtomicInteger();

    public JudgeNodeRouter(JudgeNodeRepository nodes, Clock clock, JudgingProperties judging) {
        this.nodes = nodes;
        this.clock = clock;
        this.judging = judging;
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
        return !nodes.online(languageId, now()).isEmpty();
    }

    /** 优先避开本任务已经尝试的节点。全部满载或冷却时让调用方走原有的繁忙或退避流程。 */
    public Lease acquire(String languageId, Workload workload, Set<String> excludedNodeIds) {
        boolean trial = workload == Workload.TRIAL;
        var candidates = new ArrayList<>(nodes.candidates(languageId, now()));
        candidates.removeIf(c -> !c.hasSpace(trial));
        if (candidates.isEmpty()) return null;

        // 首先轮换同负载节点。自测尽量避开在判正式题目的节点，按并发数衡量每个槽位的负担。
        Collections.rotate(candidates, -cursor.getAndIncrement());
        candidates.sort(Comparator.comparing(
                        (Candidate c) -> excludedNodeIds.contains(c.node().nodeId()))
                .thenComparing(c -> trial && c.formal() > 0)
                .thenComparingDouble(c -> (double) c.active() / c.parallelism()));

        Duration budget = switch (workload) {
            case FORMAL -> FormalProperties.MAX_EXECUTION_BUDGET;
            case TRIAL -> CustomRunProperties.DEADLINE;
            case CALIBRATION -> judging.judgeTimeout();
        };
        var token = UUID.randomUUID();
        for (var candidate : candidates) {
            var slot =
                    new Reservation(token, candidate.node(), languageId, workload.name(), budget.plus(DISPATCH_GRACE));
            if (nodes.reserve(slot)) return new Lease(slot);
        }
        return null;
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }

    public final class Lease implements AutoCloseable {
        private final Reservation slot;
        private final AtomicBoolean released = new AtomicBoolean();
        private boolean failed;

        private Lease(Reservation slot) {
            this.slot = slot;
        }

        public Node node() {
            return slot.node();
        }

        public void markFailed() {
            failed = true;
        }

        public void markSucceeded() {
            failed = false;
        }

        @Override
        public void close() {
            if (released.compareAndSet(false, true)) {
                nodes.release(slot, failed ? FAILURE_COOLDOWN : Duration.ZERO);
            }
        }
    }
}
