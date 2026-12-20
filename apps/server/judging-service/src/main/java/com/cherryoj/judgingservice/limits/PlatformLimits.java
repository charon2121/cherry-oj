package com.cherryoj.judgingservice.limits;

import com.cherryoj.judgingservice.formal.FormalProperties;
import java.time.Duration;
import org.springframework.stereotype.Component;

/** 平台上限，启动时与墙钟推算规则一起核对。 */
@Component
public class PlatformLimits {
    // 与 docs/protocols/sandbox-executor.md 第 5 节的单次执行上限一致。
    private static final long JUDGE_MAX_CPU_NS = Duration.ofSeconds(60).toNanos();
    private static final long JUDGE_MAX_MEMORY_BYTES = 1L << 30;
    private static final long JUDGE_MAX_CLOCK_NS = Duration.ofSeconds(120).toNanos();

    private final long maxCpuNs;
    private final long maxMemoryBytes;

    public PlatformLimits(LimitsProperties limits, FormalProperties formal) {
        if (limits.maxCpuNs() > JUDGE_MAX_CPU_NS) {
            throw new IllegalArgumentException("cherry.judging.limits.max-cpu-ns exceeds " + JUDGE_MAX_CPU_NS);
        }
        if (limits.maxMemoryBytes() > JUDGE_MAX_MEMORY_BYTES) {
            throw new IllegalArgumentException(
                    "cherry.judging.limits.max-memory-bytes exceeds " + JUDGE_MAX_MEMORY_BYTES);
        }
        // 两项均为正整数。先除再比较，避免乘积溢出到负数导致错误放行。
        if (limits.maxCpuNs() > JUDGE_MAX_CLOCK_NS / formal.wallRatio()) {
            throw new IllegalArgumentException(
                    "cherry.judging.limits.max-cpu-ns × cherry.formal.wall-ratio exceeds the judge clock bound");
        }
        this.maxCpuNs = limits.maxCpuNs();
        this.maxMemoryBytes = limits.maxMemoryBytes();
    }

    public long maxCpuNs() {
        return maxCpuNs;
    }

    public long maxMemoryBytes() {
        return maxMemoryBytes;
    }

    public long maxClockNs() {
        return JUDGE_MAX_CLOCK_NS;
    }
}
