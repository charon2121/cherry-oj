package com.cherryoj.judgingservice.persistence;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.config.JudgingProperties;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.*;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.concurrent.ConcurrentHashMap;

/** HTTP 和任务测试隔离数据库，跨实例容量与冷却由 JudgeNodeRegistryIntegrationTests 覆盖。 */
public final class StubJudgeNodes {
    private StubJudgeNodes() {}

    public static JudgeNodeRouter router(JudgeNodeRepository nodes, Clock clock) {
        return new JudgeNodeRouter(nodes, clock, new JudgingProperties(Duration.ofMinutes(10)));
    }

    public static void available(JudgeNodeRepository nodes, Clock clock, String language, Node... online) {
        var cooldowns = new ConcurrentHashMap<String, LocalDateTime>();
        when(nodes.candidates(eq(language), any())).thenAnswer(call -> {
            LocalDateTime now = call.getArgument(1);
            return Arrays.stream(online)
                    .filter(node -> !cooldowns
                            .getOrDefault(node.nodeId(), LocalDateTime.MIN)
                            .isAfter(now))
                    .map(node -> new Candidate(node, 1, 8, 0, 0, 0))
                    .toList();
        });
        when(nodes.reserve(any())).thenReturn(true);
        doAnswer(call -> {
                    Reservation slot = call.getArgument(0);
                    Duration cooldown = call.getArgument(1);
                    if (!cooldown.isZero())
                        cooldowns.put(
                                slot.node().nodeId(), LocalDateTime.now(clock).plus(cooldown));
                    return null;
                })
                .when(nodes)
                .release(any(), any());
    }
}
