package judge

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"cherry-oj/judge-engine/internal/contract"
	judgeconfig "cherry-oj/judge-engine/judge/config"
)

type unreachableExecution struct{}

func (unreachableExecution) Upload(context.Context, io.Reader) (string, error) {
	return "", errors.New("connection refused")
}
func (unreachableExecution) Run(context.Context, contract.RunSpec) (contract.RunResult, error) {
	return contract.RunResult{}, errors.New("connection refused")
}
func (unreachableExecution) Delete(context.Context, string) error { return nil }

// SE 的原因只写在响应里；judge 必须自己留痕，否则排查只能去调用方翻响应。
func TestSystemErrorIsLoggedWithReason(t *testing.T) {
	var logs bytes.Buffer
	s := &judgeService{execution: unreachableExecution{}, config: judgeconfig.Default().Judge,
		logger: slog.New(slog.NewJSONHandler(&logs, nil))}
	req := contract.JudgeRequest{SubmissionID: "s-7", LanguageID: "python", Source: "print(1)",
		Mode: contract.ModeTrial, Limits: contract.JudgeLimits{CPUNs: 1e9, MemoryBytes: 64 << 20},
		Testcases: []contract.TestcaseSpec{{Input: "1\n", Expected: new("1\n")}}}
	if result, err := s.Judge(context.Background(), req); err != nil || result.Verdict != contract.VerdictSE {
		t.Fatalf("sandbox 不可用应判 SE: %+v err=%v", result, err)
	}
	out := logs.String()
	if !strings.Contains(out, `"msg":"judge.result.system_error"`) || !strings.Contains(out, "s-7") || !strings.Contains(out, "connection refused") {
		t.Fatalf("SE 没有带原因留痕: %s", out)
	}
}

// 多容量配置下，自测配额最多占总容量的一半，不能把正式判题的保底名额挤空。
func TestAdmissionIsolatesTrialFromSubmit(t *testing.T) {
	a := newAdmission(4)
	r1, err := a.admit(contract.ModeTrial)
	if err != nil {
		t.Fatalf("trial 1 failed: %v", err)
	}
	defer r1()
	r2, err := a.admit(contract.ModeTrial)
	if err != nil {
		t.Fatalf("trial 2 failed: %v", err)
	}
	defer r2()
	if _, err := a.admit(contract.ModeTrial); !errors.Is(err, errTrialBusy) {
		t.Fatalf("trial 3 err = %v, want errTrialBusy", err)
	}
	// 自测满额时，正式提交仍能拿到保留容量。
	s1, err := a.admit(contract.ModeSubmit)
	if err != nil {
		t.Fatalf("submit 1 failed while trial full: %v", err)
	}
	defer s1()
	s2, err := a.admit(contract.ModeSubmit)
	if err != nil {
		t.Fatalf("submit 2 failed: %v", err)
	}
	if _, err := a.admit(contract.ModeSubmit); !errors.Is(err, errJudgeBusy) {
		t.Fatalf("submit 3 err = %v, want errJudgeBusy", err)
	}
	s2()
	s3, err := a.admit(contract.ModeSubmit)
	if err != nil {
		t.Fatalf("submit after release failed: %v", err)
	}
	s3()
}
