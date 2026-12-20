package flow_test

import (
	"context"
	"strings"
	"testing"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/config"
	"cherry-oj/judge-engine/judge/flow"
)

// 请求推出的墙钟（显式值或 cpuNs × clockRatio）超过执行层硬界时，执行器必然拒绝；
// 必须在上传源码前就以 SE 说清楚，而不是让它变成一次莫名的平台错误。
func TestJudgeChecksExecutionWallAgainstHardLimitBeforeUpload(t *testing.T) {
	for _, explicit := range []bool{false, true} {
		for _, delta := range []int64{-1, 0, 1} {
			cfg := judgeConfig()
			cfg.ClockRatio = 2
			req := oneTestcaseRequest("cpp")
			wall := config.MaxClockNs + delta
			if explicit {
				req.Limits.ClockNs = wall
			} else {
				req.Limits.CPUNs = config.MaxClockNs/2 + delta
			}
			fake := &fakeExecution{runs: []runReply{compileOK(), runOK("answer\n")}}
			result, err := flow.Judge(context.Background(), fake, cfg, req, nil)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if delta <= 0 {
				if result.Verdict != contract.VerdictAC || len(fake.calls) != 2 {
					t.Fatalf("valid wall rejected (explicit=%v): %+v", explicit, result)
				}
				continue
			}
			if result.Verdict != contract.VerdictSE || !strings.Contains(result.Message, "wall-clock hard limit") || !strings.Contains(result.Message, "clockNs") {
				t.Fatalf("budget conflict not explained (explicit=%v delta=%d): %+v", explicit, delta, result)
			}
			if len(fake.uploaded) != 0 || len(fake.calls) != 0 {
				t.Fatal("conflicting request reached sandbox")
			}
		}
	}
}

func TestJudgeRejectsExcessiveResourcesBeforeUpload(t *testing.T) {
	for _, limits := range []contract.JudgeLimits{
		{CPUNs: 60_000_000_001, ClockNs: 1, MemoryBytes: 1},
		{CPUNs: 1, ClockNs: 1, MemoryBytes: (1 << 30) + 1},
	} {
		req := oneTestcaseRequest("cpp")
		req.Limits = limits
		fake := &fakeExecution{}
		result := mustJudge(t, context.Background(), fake, judgeConfig(), req, nil)
		if result.Verdict != contract.VerdictSE || len(fake.uploaded) != 0 || len(fake.calls) != 0 {
			t.Fatalf("execution accepted %+v", limits)
		}
	}
}
