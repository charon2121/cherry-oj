package flow_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"unicode/utf8"

	"cherry-oj/judge-engine/execution/pool"
	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/config"
	"cherry-oj/judge-engine/judge/flow"
	"cherry-oj/judge-engine/judge/testcase"
)

type runReply struct {
	result contract.RunResult
	err    error
}

type deletion struct {
	ref    string
	ctxErr error
}

type fakeExecution struct {
	runs         []runReply
	calls        []contract.RunSpec
	uploaded     [][]byte
	deleted      []deletion
	uploadErrors map[int]error // key 是从 1 开始的第几次 Upload
	deleteErr    error
	onRun        func(call int)
}

func (f *fakeExecution) Upload(ctx context.Context, body io.Reader) (string, error) {
	b, err := io.ReadAll(body)
	if err != nil {
		return "", err
	}
	f.uploaded = append(f.uploaded, b)
	call := len(f.uploaded)
	if err := f.uploadErrors[call]; err != nil {
		return "", err
	}
	return fmt.Sprintf("ref-%d", call), nil
}

func (f *fakeExecution) Run(ctx context.Context, spec contract.RunSpec) (contract.RunResult, error) {
	f.calls = append(f.calls, spec)
	call := len(f.calls)
	if f.onRun != nil {
		f.onRun(call)
	}
	if call > len(f.runs) {
		return contract.RunResult{}, fmt.Errorf("unexpected Run call %d", call)
	}
	reply := f.runs[call-1]
	return reply.result, reply.err
}

func (f *fakeExecution) Delete(ctx context.Context, ref string) error {
	f.deleted = append(f.deleted, deletion{ref: ref, ctxErr: ctx.Err()})
	return f.deleteErr
}

func judgeConfig() config.Settings {
	return config.Default().Judge
}

func trialRequest(language string, testcases ...contract.TestcaseSpec) contract.JudgeRequest {
	return contract.JudgeRequest{
		SubmissionID: "submission-1",
		ProblemID:    "problem-1",
		LanguageID:   language,
		Source:       "source code",
		Limits: contract.JudgeLimits{
			CPUNs:       1_000,
			MemoryBytes: 2_000,
		},
		Mode:      contract.ModeTrial,
		Testcases: testcases,
	}
}

func oneTestcaseRequest(language string) contract.JudgeRequest {
	return trialRequest(language, contract.TestcaseSpec{Input: "input\n", Expected: new("answer\n"), Name: "sample"})
}

func compileOK() runReply {
	return runReply{result: contract.RunResult{
		Status:    contract.StatusOK,
		Artifacts: map[string]string{"Main": "executable-ref"},
	}}
}

func runOK(stdout string) runReply {
	return runReply{result: contract.RunResult{Status: contract.StatusOK, Stdout: stdout}}
}

func TestInterpretedCoreRunsBothSourcesWithItsRuntimeEnvironment(t *testing.T) {
	req := oneTestcaseRequest("pypy")
	req.SolutionSource = "user source"
	fake := &fakeExecution{runs: []runReply{runOK("answer\n")}}
	result := mustJudge(t, context.Background(), fake, judgeConfig(), req, nil)
	if result.Verdict != contract.VerdictAC || len(fake.calls) != 1 {
		t.Fatalf("interpreted request unexpectedly compiled or failed: %+v, calls=%d", result, len(fake.calls))
	}
	spec := fake.calls[0]
	if spec.Toolchain != "pypy" || !slices.Equal(spec.Env, []string{"PYPY_GC_NURSERY=4MB"}) {
		t.Fatalf("runtime configuration lost: %+v", spec)
	}
	if len(spec.Inputs) != 2 || spec.Inputs["Main.py"].Ref == "" || spec.Inputs["solution.py"].Ref == "" {
		t.Fatalf("interpreted CORE must carry both source files: %+v", spec.Inputs)
	}
}

func TestJavaCoreCompilesBothSourcesAndRunsOnlyJarWithFrozenMemory(t *testing.T) {
	req := oneTestcaseRequest("java")
	req.SolutionSource = "user Java source"
	req.Limits.MemoryBytes = 256<<20 + 1023
	fake := &fakeExecution{runs: []runReply{{result: contract.RunResult{
		Status: contract.StatusOK, Artifacts: map[string]string{"Main.jar": "jar-ref"},
	}}, runOK("answer\n")}}
	cfg := judgeConfig()
	result := mustJudge(t, context.Background(), fake, cfg, req, nil)
	if result.Verdict != contract.VerdictAC || len(fake.calls) != 2 {
		t.Fatalf("Java CORE failed: %+v, calls=%d", result, len(fake.calls))
	}
	compile, run := fake.calls[0], fake.calls[1]
	if len(compile.Inputs) != 2 || compile.Inputs["Main.java"].Ref == "" || compile.Inputs["Solution.java"].Ref == "" {
		t.Fatalf("CORE source organization lost: %+v", compile.Inputs)
	}
	if len(run.Inputs) != 1 || run.Inputs["Main.jar"].Ref != "jar-ref" {
		t.Fatalf("compiled runtime must only receive jar: %+v", run.Inputs)
	}
	compileHeap := fmt.Sprintf("-J-Xmx%d", cfg.Compile.MemoryBytes/1024*1024)
	if strings.Count(strings.Join(compile.Command, " "), compileHeap) != 2 || !slices.Contains(run.Command, "-Xmx268435456") {
		t.Fatalf("compile and problem memory mixed: %v / %v", compile.Command, run.Command)
	}
	if run.Limits.MemoryBytes != req.Limits.MemoryBytes || compile.Limits.MemoryBytes != cfg.Compile.MemoryBytes {
		t.Fatal("JVM heap alignment changed the actual stage limits")
	}
}

func TestJudgeCompiledACBuildsExpectedSpecs(t *testing.T) {
	cfg := judgeConfig()
	req := trialRequest("cpp",
		contract.TestcaseSpec{Input: "1 2\n", Expected: new("3\n"), Name: "first"},
		contract.TestcaseSpec{Input: "3 4\n", Expected: new("7\n"), Name: "second"},
	)
	fake := &fakeExecution{runs: []runReply{
		compileOK(),
		{result: contract.RunResult{Status: contract.StatusOK, Stdout: "3\n", CPUNs: 11, MemoryBytes: 40}},
		{result: contract.RunResult{Status: contract.StatusOK, Stdout: "7\n", CPUNs: 22, MemoryBytes: 30}},
	}}

	result := mustJudge(t, context.Background(), fake, cfg, req, nil)

	if result.Verdict != contract.VerdictAC || result.Score != 100 {
		t.Fatalf("result = %+v", result)
	}
	if len(result.TestcaseResults) != 2 || result.TestcaseResults[0].Name != "first" || result.TestcaseResults[1].Name != "second" {
		t.Fatalf("testcases = %+v", result.TestcaseResults)
	}
	if result.CPUNs != 22 || result.MemoryBytes != 40 {
		t.Errorf("aggregate time/memory = %d/%d, want 22/40", result.CPUNs, result.MemoryBytes)
	}
	if len(fake.calls) != 3 {
		t.Fatalf("Run calls = %d, want compile + 2 testcases", len(fake.calls))
	}

	compile := fake.calls[0]
	if strings.Join(compile.Command, " ") != "g++ Main.cpp -o Main -O2 -std=c++17" {
		t.Errorf("compile command = %v", compile.Command)
	}
	if compile.Inputs["Main.cpp"].Ref != "ref-1" || !reflect.DeepEqual(compile.Artifacts, []string{"Main"}) {
		t.Errorf("compile spec = %+v", compile)
	}
	if compile.Limits.CPUNs != cfg.Compile.CPUNs ||
		compile.Limits.ClockNs != cfg.Compile.ClockNs ||
		compile.Limits.MemoryBytes != cfg.Compile.MemoryBytes {
		t.Errorf("compile limits = %+v", compile.Limits)
	}

	for i, wantInput := range []string{"1 2\n", "3 4\n"} {
		run := fake.calls[i+1]
		if run.Inputs["Main"].Ref != "executable-ref" {
			t.Errorf("case %d executable input = %+v", i+1, run.Inputs)
		}
		if run.Stdin == nil || run.Stdin.Text != wantInput || run.Stdin.Ref != "" {
			t.Errorf("case %d stdin = %+v", i+1, run.Stdin)
		}
		if run.Limits.CPUNs != req.Limits.CPUNs ||
			run.Limits.MemoryBytes != req.Limits.MemoryBytes ||
			run.Limits.ClockNs != req.Limits.CPUNs*cfg.ClockRatio {
			t.Errorf("case %d limits = %+v", i+1, run.Limits)
		}
		if run.Limits.StdoutMaxBytes != cfg.Output.StdoutMaxBytes ||
			run.Limits.StderrMaxBytes != cfg.Output.StderrMaxBytes {
			t.Errorf("case %d output limits = %+v", i+1, run.Limits)
		}
	}

	if got := deletedRefs(fake.deleted); !reflect.DeepEqual(got, []string{"executable-ref", "ref-1"}) {
		t.Errorf("deleted refs = %v", got)
	}
	for _, c := range result.TestcaseResults {
		if c.Output != nil {
			t.Errorf("AC case should not include output: %+v", c)
		}
	}
}

func TestJudgeInterpretedLanguageSkipsCompile(t *testing.T) {
	fake := &fakeExecution{runs: []runReply{runOK("answer\n")}}
	result := mustJudge(t, context.Background(), fake, judgeConfig(), oneTestcaseRequest("python"), nil)

	if result.Verdict != contract.VerdictAC {
		t.Fatalf("result = %+v", result)
	}
	if len(fake.calls) != 1 {
		t.Fatalf("python should run once without compiling, calls = %d", len(fake.calls))
	}
	if fake.calls[0].Inputs["Main.py"].Ref != "ref-1" {
		t.Errorf("python source input = %+v", fake.calls[0].Inputs)
	}
}

func TestJudgeDefaultsEmptyModeToSubmit(t *testing.T) {
	data := writeTestData(t, map[string][2]string{
		"1": {"input", "answer"},
	})
	cfg := submitConfig(t)
	req := contract.JudgeRequest{
		SubmissionID:     "submission-1",
		ProblemID:        "problem-1",
		TestDataLocation: data.location,
		LanguageID:       "python",
		Source:           "print('answer')",
		Limits:           contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
		// Mode 故意留空：flow 入口应当兜底成 submit。
	}
	fake := &fakeExecution{runs: []runReply{runOK("answer")}}

	result := mustJudge(t, context.Background(), fake, cfg, req, nil)
	if result.Verdict != contract.VerdictAC || len(result.TestcaseResults) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

func TestJudgeExplicitClockLimitOverridesConfiguredRatio(t *testing.T) {
	cfg := judgeConfig()
	cfg.ClockRatio = 999
	req := oneTestcaseRequest("python")
	req.Limits.ClockNs = 77
	fake := &fakeExecution{runs: []runReply{runOK("answer\n")}}

	result := mustJudge(t, context.Background(), fake, cfg, req, nil)
	if result.Verdict != contract.VerdictAC {
		t.Fatalf("result = %+v", result)
	}
	if got := fake.calls[0].Limits.ClockNs; got != 77 {
		t.Errorf("ClockNs = %d, want explicit request value 77", got)
	}
}

func TestJudgeMapsRunStatuses(t *testing.T) {
	tests := []struct {
		name    string
		status  contract.Status
		want    contract.Verdict
		message string
	}{
		{"TLE", contract.StatusTimeLimitExceeded, contract.VerdictTLE, ""},
		{"MLE", contract.StatusMemoryLimitExceeded, contract.VerdictMLE, ""},
		{"OLE", contract.StatusOutputLimitExceeded, contract.VerdictOLE, ""},
		{"nonzero", contract.StatusNonzeroExit, contract.VerdictRE, "runtime failed"},
		{"signal", contract.StatusSignalled, contract.VerdictRE, "runtime failed"},
		{"workspace", contract.StatusWorkspaceError, contract.VerdictSE, "workspace failed"},
		{"internal", contract.StatusInternalError, contract.VerdictSE, "internal failed"},
		{"unknown", contract.Status("FutureStatus"), contract.VerdictSE, ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fake := &fakeExecution{runs: []runReply{{result: contract.RunResult{
				Status: tt.status,
				Stdout: "partial output",
				Stderr: "runtime failed",
				Error:  tt.message,
			}}}}
			result := mustJudge(t, context.Background(), fake, judgeConfig(), oneTestcaseRequest("python"), nil)
			if result.Verdict != tt.want || len(result.TestcaseResults) != 1 || result.TestcaseResults[0].Verdict != tt.want {
				t.Fatalf("result = %+v, want %s", result, tt.want)
			}
			if result.TestcaseResults[0].Output == nil {
				t.Error("non-AC case should include captured output")
			}
			if tt.message != "" && !strings.Contains(result.TestcaseResults[0].Message, tt.message) {
				t.Errorf("message = %q, want %q", result.TestcaseResults[0].Message, tt.message)
			}
		})
	}
}

func TestJudgeCompileOutcomes(t *testing.T) {
	tests := []struct {
		name        string
		reply       runReply
		want        contract.Verdict
		wantMessage string
	}{
		{"HTTP failure is SE", runReply{err: errors.New("sandbox down")}, contract.VerdictSE, "sandbox down"},
		{"nonzero is CE", runReply{result: contract.RunResult{Status: contract.StatusNonzeroExit, Stderr: "syntax error details"}}, contract.VerdictCE, "synt"},
		{"compile TLE is CE", runReply{result: contract.RunResult{Status: contract.StatusTimeLimitExceeded, Stderr: "too complex"}}, contract.VerdictCE, "too "},
		{"infrastructure status is SE", runReply{result: contract.RunResult{Status: contract.StatusInternalError, Error: "store failed"}}, contract.VerdictSE, "store failed"},
		{"missing artifact is SE", runReply{result: contract.RunResult{Status: contract.StatusOK}}, contract.VerdictSE, "without artifact"},
		{"unknown status is SE", runReply{result: contract.RunResult{Status: contract.Status("FutureStatus")}}, contract.VerdictSE, "unknown sandbox status"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := judgeConfig()
			cfg.MessageExcerptBytes = 4
			fake := &fakeExecution{runs: []runReply{tt.reply}}
			result := mustJudge(t, context.Background(), fake, cfg, oneTestcaseRequest("cpp"), nil)
			if result.Verdict != tt.want {
				t.Fatalf("result = %+v, want %s", result, tt.want)
			}
			if !strings.Contains(result.Message, tt.wantMessage) {
				t.Errorf("message = %q, want substring %q", result.Message, tt.wantMessage)
			}
			if len(fake.calls) != 1 {
				t.Errorf("compile failure should stop before testcases, calls = %d", len(fake.calls))
			}
		})
	}
}

func TestJudgeValidatesBeforeCallingSandbox(t *testing.T) {
	tests := []struct {
		name string
		cfg  config.Settings
		req  contract.JudgeRequest
	}{
		{"invalid mode", judgeConfig(), func() contract.JudgeRequest {
			r := oneTestcaseRequest("python")
			r.Mode = "official"
			return r
		}()},
		{"zero limits", judgeConfig(), func() contract.JudgeRequest {
			r := oneTestcaseRequest("python")
			r.Limits = contract.JudgeLimits{}
			return r
		}()},
		{"unknown language", judgeConfig(), oneTestcaseRequest("brainfuck")},
		{"solution file for a language without CORE", judgeConfig(), func() contract.JudgeRequest {
			r := oneTestcaseRequest("python")
			r.SolutionSource = "def f(): pass\n"
			return r
		}()},
		{"no trial testcases", judgeConfig(), trialRequest("python")},
		{"invalid clock ratio", func() config.Settings {
			c := judgeConfig()
			c.ClockRatio = 0
			return c
		}(), oneTestcaseRequest("python")},
		{"clock overflow", judgeConfig(), func() contract.JudgeRequest {
			r := oneTestcaseRequest("python")
			r.Limits.CPUNs = math.MaxInt64
			return r
		}()},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fake := &fakeExecution{}
			result := mustJudge(t, context.Background(), fake, tt.cfg, tt.req, nil)
			if result.Verdict != contract.VerdictSE || result.Message == "" {
				t.Fatalf("result = %+v", result)
			}
			if len(fake.uploaded) != 0 || len(fake.calls) != 0 {
				t.Errorf("invalid request reached sandbox: uploads=%d runs=%d", len(fake.uploaded), len(fake.calls))
			}
		})
	}
}

func TestJudgeUploadFailureIsSE(t *testing.T) {
	fake := &fakeExecution{uploadErrors: map[int]error{1: errors.New("store unavailable")}}
	result := mustJudge(t, context.Background(), fake, judgeConfig(), oneTestcaseRequest("python"), nil)
	if result.Verdict != contract.VerdictSE || !strings.Contains(result.Message, "store unavailable") {
		t.Fatalf("result = %+v", result)
	}
	if len(fake.calls) != 0 || len(fake.deleted) != 0 {
		t.Errorf("failed upload should not run or delete an unknown ref")
	}
}

// CORE：驱动文件与用户文件一起进编译沙箱，文件名来自语言表；运行沙箱只放编译产物，两份源码都不进去。
func TestJudgeCoreCompilesDriverWithSolutionFile(t *testing.T) {
	req := oneTestcaseRequest("cpp")
	req.Source = "#include \"solution.cpp\"\nint main() {}\n"
	req.SolutionSource = "#include <bits/stdc++.h>\nclass Solution {};\n"
	fake := &fakeExecution{runs: []runReply{compileOK(), runOK("answer\n")}}

	result := mustJudge(t, context.Background(), fake, judgeConfig(), req, nil)

	if result.Verdict != contract.VerdictAC {
		t.Fatalf("result = %+v", result)
	}
	if len(fake.uploaded) != 2 || string(fake.uploaded[0]) != req.Source || string(fake.uploaded[1]) != req.SolutionSource {
		t.Fatalf("uploads = %q, want driver then solution", fake.uploaded)
	}
	compile := fake.calls[0]
	want := map[string]contract.FileSource{"Main.cpp": {Ref: "ref-1"}, "solution.cpp": {Ref: "ref-2"}}
	if !reflect.DeepEqual(compile.Inputs, want) {
		t.Errorf("compile inputs = %+v, want %+v", compile.Inputs, want)
	}
	if run := fake.calls[1]; !reflect.DeepEqual(run.Inputs, map[string]contract.FileSource{"Main": {Ref: "executable-ref"}}) {
		t.Errorf("run inputs = %+v, want only the executable", run.Inputs)
	}
	if got := deletedRefs(fake.deleted); !reflect.DeepEqual(got, []string{"executable-ref", "ref-1", "ref-2"}) {
		t.Errorf("deleted refs = %v", got)
	}
}

// 用户文件上传失败：判 SE，已经上传的驱动文件也要释放。
func TestJudgeCoreSolutionUploadFailureIsSE(t *testing.T) {
	req := oneTestcaseRequest("cpp")
	req.SolutionSource = "class Solution {};\n"
	fake := &fakeExecution{uploadErrors: map[int]error{2: errors.New("store unavailable")}}

	result := mustJudge(t, context.Background(), fake, judgeConfig(), req, nil)

	if result.Verdict != contract.VerdictSE || !strings.Contains(result.Message, "upload solution") {
		t.Fatalf("result = %+v", result)
	}
	if len(fake.calls) != 0 {
		t.Errorf("failed upload should not compile, runs = %d", len(fake.calls))
	}
	if got := deletedRefs(fake.deleted); !reflect.DeepEqual(got, []string{"ref-1"}) {
		t.Errorf("deleted refs = %v, want the driver ref", got)
	}
}

func TestJudgeSmallInputInlinesAndLargeInputUsesRef(t *testing.T) {
	cfg := judgeConfig()
	cfg.InlineThresholdBytes = 3
	req := trialRequest("python",
		contract.TestcaseSpec{Input: "abc", Expected: new("ok")},
		contract.TestcaseSpec{Input: "abcd", Expected: new("ok")},
	)
	fake := &fakeExecution{runs: []runReply{runOK("ok"), runOK("ok")}}

	result := mustJudge(t, context.Background(), fake, cfg, req, nil)
	if result.Verdict != contract.VerdictAC {
		t.Fatalf("result = %+v", result)
	}
	if fake.calls[0].Stdin == nil || fake.calls[0].Stdin.Text != "abc" || fake.calls[0].Stdin.Ref != "" {
		t.Errorf("small stdin = %+v", fake.calls[0].Stdin)
	}
	if fake.calls[1].Stdin == nil || fake.calls[1].Stdin.Ref != "ref-2" || fake.calls[1].Stdin.Text != "" {
		t.Errorf("large stdin = %+v", fake.calls[1].Stdin)
	}
	if len(fake.uploaded) != 2 || string(fake.uploaded[1]) != "abcd" {
		t.Errorf("uploads = %q", fake.uploaded)
	}
	if got := deletedRefs(fake.deleted); !reflect.DeepEqual(got, []string{"ref-2", "ref-1"}) {
		t.Errorf("deleted refs = %v", got)
	}
}

func TestJudgeCleanupSurvivesRequestCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cfg := judgeConfig()
	cfg.InlineThresholdBytes = 1
	fake := &fakeExecution{
		runs: []runReply{{err: context.Canceled}},
		onRun: func(call int) {
			cancel()
		},
	}

	result := mustJudge(t, ctx, fake, cfg, trialRequest("python", contract.TestcaseSpec{Input: "large"}), nil)
	if result.Verdict != contract.VerdictSE {
		t.Fatalf("result = %+v", result)
	}
	if got := deletedRefs(fake.deleted); !reflect.DeepEqual(got, []string{"ref-2", "ref-1"}) {
		t.Fatalf("deleted refs = %v", got)
	}
	for _, d := range fake.deleted {
		if d.ctxErr != nil {
			t.Errorf("cleanup ref %s used canceled context: %v", d.ref, d.ctxErr)
		}
	}
}

func TestJudgeConcealsAndRevealsExpectedOutput(t *testing.T) {
	data := writeTestData(t, map[string][2]string{
		"1": {"input\n", "secret-answer\n"},
	})
	req := contract.JudgeRequest{
		SubmissionID:     "submission-1",
		ProblemID:        "problem-1",
		TestDataLocation: data.location,
		LanguageID:       "python",
		Source:           "print('wrong')",
		Limits:           contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
		Mode:             contract.ModeSubmit,
	}

	for _, reveal := range []bool{false, true} {
		t.Run(fmt.Sprintf("reveal=%v", reveal), func(t *testing.T) {
			cfg := submitConfig(t)
			cfg.RevealExpected = reveal
			fake := &fakeExecution{runs: []runReply{runOK("wrong-answer\n")}}

			result := mustJudge(t, context.Background(), fake, cfg, req, nil)
			if result.Verdict != contract.VerdictWA || len(result.TestcaseResults) != 1 || result.TestcaseResults[0].Diff == nil {
				t.Fatalf("result = %+v", result)
			}
			want := ""
			if reveal {
				want = "secret-answer"
			}
			if result.TestcaseResults[0].Diff.Want != want {
				t.Errorf("Diff.Want = %q, want %q", result.TestcaseResults[0].Diff.Want, want)
			}
			encoded, err := json.Marshal(result)
			if err != nil {
				t.Fatal(err)
			}
			if !reveal && (strings.Contains(string(encoded), `"want"`) || strings.Contains(string(encoded), "secret-answer")) {
				t.Errorf("concealed response leaked expected output: %s", encoded)
			}
			calls, err := json.Marshal(fake.calls)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(calls), "secret-answer") {
				t.Errorf("expected output was sent to sandbox: %s", calls)
			}
		})
	}
}

func TestJudgeWhitespacePolicyAndRAN(t *testing.T) {
	t.Run("strict whitespace produces PE", func(t *testing.T) {
		cfg := judgeConfig()
		cfg.StrictWhitespace = true
		fake := &fakeExecution{runs: []runReply{runOK("3")}}
		result := mustJudge(t, context.Background(), fake, cfg,
			trialRequest("python", contract.TestcaseSpec{Input: "", Expected: new("3\n")}), nil)
		if result.Verdict != contract.VerdictPE || result.TestcaseResults[0].Diff != nil {
			t.Fatalf("result = %+v", result)
		}
	})

	for _, tc := range []struct {
		stdout string
		want   contract.Verdict
	}{
		{"", contract.VerdictAC},
		{"x", contract.VerdictWA},
	} {
		t.Run("explicit empty answer produces "+string(tc.want), func(t *testing.T) {
			fake := &fakeExecution{runs: []runReply{runOK(tc.stdout)}}
			result := mustJudge(t, context.Background(), fake, judgeConfig(),
				trialRequest("python", contract.TestcaseSpec{Expected: new("")}), nil)
			if result.Verdict != tc.want {
				t.Fatalf("result = %+v", result)
			}
		})
	}

	t.Run("missing expected produces RAN", func(t *testing.T) {
		fake := &fakeExecution{runs: []runReply{runOK("diagnostic output")}}
		result := mustJudge(t, context.Background(), fake, judgeConfig(),
			trialRequest("python", contract.TestcaseSpec{Input: "input"}), nil)
		if result.Verdict != contract.VerdictRAN || result.Score != 0 || result.TestcaseResults[0].Output == nil {
			t.Fatalf("result = %+v", result)
		}
	})
}

func TestJudgeRunsAllCasesAndKeepsWorstVerdict(t *testing.T) {
	req := trialRequest("python",
		contract.TestcaseSpec{Input: "1", Expected: new("x")},
		contract.TestcaseSpec{Input: "2", Expected: new("x")},
	)
	fake := &fakeExecution{runs: []runReply{
		{result: contract.RunResult{Status: contract.StatusTimeLimitExceeded, CPUNs: 50, MemoryBytes: 10}},
		{result: contract.RunResult{Status: contract.StatusMemoryLimitExceeded, CPUNs: 20, MemoryBytes: 90}},
	}}
	result := mustJudge(t, context.Background(), fake, judgeConfig(), req, nil)
	if result.Verdict != contract.VerdictMLE || len(result.TestcaseResults) != 2 || len(fake.calls) != 2 {
		t.Fatalf("result = %+v calls=%d", result, len(fake.calls))
	}
	if result.CPUNs != 50 || result.MemoryBytes != 90 {
		t.Errorf("aggregate = %d/%d", result.CPUNs, result.MemoryBytes)
	}
}

func TestJudgeOutputExcerptPreservesUTF8Boundary(t *testing.T) {
	cfg := judgeConfig()
	cfg.OutputExcerptBytes = 3 // "a你" 需要 4 字节，不能留下半个“你”
	fake := &fakeExecution{runs: []runReply{runOK("a你b")}}
	result := mustJudge(t, context.Background(), fake, cfg,
		trialRequest("python", contract.TestcaseSpec{Input: "", Expected: new("different")}), nil)

	output := result.TestcaseResults[0].Output
	if output == nil {
		t.Fatal("WA should include output")
	}
	if output.Excerpt != "a" || output.Bytes != int64(len("a你b")) || !output.Truncated {
		t.Errorf("output = %+v", output)
	}
	if !utf8.ValidString(output.Excerpt) {
		t.Errorf("excerpt is invalid UTF-8: %q", output.Excerpt)
	}
}

// 判题读的是私有副本；副本里的答案文件在运行中消失，这个点必须判 SE，而不是当作答案为空。
func TestJudgeExpectedFileDisappearsIsSE(t *testing.T) {
	data := writeTestData(t, map[string][2]string{
		"1": {"input", "answer"},
	})
	cfg := submitConfig(t)
	req := contract.JudgeRequest{
		SubmissionID:     "submission-1",
		ProblemID:        "problem-1",
		TestDataLocation: data.location,
		LanguageID:       "python",
		Source:           "print('answer')",
		Limits:           contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
		Mode:             contract.ModeSubmit,
	}
	fake := &fakeExecution{
		runs: []runReply{runOK("answer")},
		onRun: func(call int) {
			copies, err := filepath.Glob(filepath.Join(cfg.Testdata.WorkRoot, "run-*", "1.out"))
			if err != nil || len(copies) != 1 {
				t.Fatalf("local copy of 1.out: %v %v", copies, err)
			}
			if err := os.Remove(copies[0]); err != nil {
				t.Errorf("remove expected output: %v", err)
			}
		},
	}

	result := mustJudge(t, context.Background(), fake, cfg, req, nil)
	if result.Verdict != contract.VerdictSE || !strings.Contains(result.TestcaseResults[0].Message, "open expected output") {
		t.Fatalf("result = %+v", result)
	}
}

func TestJudgeWithCacheRejectsTamperedInputBeforeRunningAnyTestcase(t *testing.T) {
	data := writeTestData(t, map[string][2]string{"1": {"1 2\n", "3\n"}})
	cfg := submitConfig(t)
	cache := testcase.NewCache(testcase.CacheOptions{})
	req := contract.JudgeRequest{
		ProblemID: "a-plus-b", TestDataLocation: data.location, Mode: contract.ModeSubmit,
		LanguageID: "python", Source: "print(sum(map(int, input().split())))",
		Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
	}
	for _, tt := range []struct {
		name  string
		input string
		want  contract.Verdict
	}{
		{"warm", "1 2\n", contract.VerdictAC},
		{"tampered_input", "1 2\ntampered\n", contract.VerdictSE},
		{"restored", "1 2\n", contract.VerdictAC},
	} {
		if err := os.WriteFile(filepath.Join(data.location, "1.in"), []byte(tt.input), 0o600); err != nil {
			t.Fatal(err)
		}
		req.SubmissionID = tt.name
		exec := &fakeExecution{runs: []runReply{runOK("3\n")}}
		result, err := flow.JudgeWithCache(t.Context(), exec, cfg, req, cache, nil)
		if err != nil || result.Verdict != tt.want || result.TestDataDigest != data.digest {
			t.Fatalf("%s: result=%+v err=%v, want %s with digest %s", tt.name, result, err, tt.want, data.digest)
		}
		if tt.want == contract.VerdictSE && (len(exec.calls) != 0 || len(result.TestcaseResults) != 0 || !strings.Contains(result.Message, "1.in")) {
			t.Fatalf("unexpected execution or missing file diagnostic: calls=%d result=%+v", len(exec.calls), result)
		}
	}
}

func TestJudgeReportsTheDigestOfTheTestData(t *testing.T) {
	data := writeTestData(t, map[string][2]string{"1": {"input", "answer"}})
	req := contract.JudgeRequest{
		SubmissionID: "submission-1", ProblemID: "problem-1", TestDataLocation: data.location,
		LanguageID: "python", Source: "print('answer')",
		Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
	}
	fake := &fakeExecution{runs: []runReply{runOK("answer")}}

	result := mustJudge(t, context.Background(), fake, submitConfig(t), req, nil)
	if result.Verdict != contract.VerdictAC || result.TestDataDigest != data.digest {
		t.Fatalf("verdict=%s digest=%q, want AC and %q", result.Verdict, result.TestDataDigest, data.digest)
	}
}

// 编译失败时测试数据已经读过，指纹照样带回；trial 模式没有数据，不带。
func TestJudgeDigestIsReportedOnCompileErrorButNotForTrial(t *testing.T) {
	data := writeTestData(t, map[string][2]string{"1": {"input", "answer"}})
	submit := contract.JudgeRequest{
		SubmissionID: "submission-1", ProblemID: "problem-1", TestDataLocation: data.location,
		LanguageID: "cpp", Source: "int main(",
		Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
	}
	failedCompile := runReply{result: contract.RunResult{Status: contract.StatusNonzeroExit, ExitCode: 1, Stderr: "error"}}

	result := mustJudge(t, context.Background(), &fakeExecution{runs: []runReply{failedCompile}}, submitConfig(t), submit, nil)
	if result.Verdict != contract.VerdictCE || result.TestDataDigest != data.digest {
		t.Errorf("CE: verdict=%s digest=%q, want CE and %q", result.Verdict, result.TestDataDigest, data.digest)
	}

	trial := mustJudge(t, context.Background(), &fakeExecution{runs: []runReply{runOK("answer")}}, judgeConfig(), oneTestcaseRequest("python"), nil)
	if trial.TestDataDigest != "" {
		t.Errorf("trial 结果不该带测试数据指纹: %q", trial.TestDataDigest)
	}
}

// 本地副本属于这次判题：无论结论是什么，判完都要删，否则每次判题在磁盘上留一份数据。
func TestJudgeRemovesTheLocalCopyWhateverTheVerdict(t *testing.T) {
	tests := []struct {
		name     string
		language string
		runs     []runReply
		want     contract.Verdict
	}{
		{"AC", "python", []runReply{runOK("answer")}, contract.VerdictAC},
		{"WA", "python", []runReply{runOK("wrong")}, contract.VerdictWA},
		{"CE", "cpp", []runReply{{result: contract.RunResult{Status: contract.StatusNonzeroExit, ExitCode: 1}}}, contract.VerdictCE},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			data := writeTestData(t, map[string][2]string{"1": {"input", "answer"}})
			cfg := submitConfig(t)
			req := contract.JudgeRequest{
				SubmissionID: "submission-1", ProblemID: "problem-1", TestDataLocation: data.location,
				LanguageID: tt.language, Source: "source",
				Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
			}

			result := mustJudge(t, context.Background(), &fakeExecution{runs: tt.runs}, cfg, req, nil)
			if result.Verdict != tt.want {
				t.Fatalf("verdict = %s, want %s", result.Verdict, tt.want)
			}
			if left, _ := os.ReadDir(cfg.Testdata.WorkRoot); len(left) != 0 {
				t.Errorf("判完后工作目录里还剩 %d 项", len(left))
			}
		})
	}
}

// 测试数据读不到：整次判题是 SE，且连源码都不该上传给执行层。
func TestJudgeWithUnreadableTestDataIsSEWithoutTouchingTheSandbox(t *testing.T) {
	for name, location := range map[string]string{
		"数据未就绪": filepath.Join(t.TempDir(), "not-written"),
		"相对路径":  "problem/data",
	} {
		t.Run(name, func(t *testing.T) {
			req := contract.JudgeRequest{
				SubmissionID: "submission-1", ProblemID: "problem-1", TestDataLocation: location,
				LanguageID: "python", Source: "print('answer')",
				Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
			}
			fake := &fakeExecution{}

			result := mustJudge(t, context.Background(), fake, submitConfig(t), req, nil)
			if result.Verdict != contract.VerdictSE || !strings.Contains(result.Message, "load testcases") {
				t.Fatalf("result = %+v", result)
			}
			if len(fake.uploaded) != 0 || len(fake.calls) != 0 {
				t.Errorf("测试数据不可用时不该碰执行层: uploads=%d runs=%d", len(fake.uploaded), len(fake.calls))
			}
		})
	}
}

// writtenTestData 是一份按测试数据协议写好的目录。
type writtenTestData struct{ location, digest string }

// writeTestData 在临时目录下按协议写出数据文件和 testdata.json；testcases 的键是测试点名，按名字排序成 testcases 的顺序。
func writeTestData(t *testing.T, testcases map[string][2]string) writtenTestData {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "problem")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(testcases))
	for name := range testcases {
		names = append(names, name)
	}
	slices.Sort(names)

	sum := func(content string) string {
		h := sha256.Sum256([]byte(content))
		return hex.EncodeToString(h[:])
	}
	var entries []map[string]any
	var lines strings.Builder
	var total int
	for _, name := range names {
		in, out := testcases[name][0], testcases[name][1]
		for file, content := range map[string]string{name + ".in": in, name + ".out": out} {
			if err := os.WriteFile(filepath.Join(dir, file), []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		entries = append(entries, map[string]any{
			"name":   name,
			"input":  map[string]any{"sizeBytes": len(in), "sha256": sum(in)},
			"output": map[string]any{"sizeBytes": len(out), "sha256": sum(out)},
		})
		fmt.Fprintf(&lines, "%s  %s.in\n%s  %s.out\n", sum(in), name, sum(out), name)
		total += len(in) + len(out)
	}
	digest := sum(lines.String())
	meta, err := json.Marshal(map[string]any{
		"schemaVersion": 1, "testcaseCount": len(entries), "totalBytes": total, "digest": digest, "testcases": entries,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "testdata.json"), meta, 0o600); err != nil {
		t.Fatal(err)
	}
	return writtenTestData{location: dir, digest: digest}
}

// submitConfig 给 submit 模式的用例一个独立的工作目录，判题结束后可以检查里面有没有残留。
func submitConfig(t *testing.T) config.Settings {
	t.Helper()
	cfg := judgeConfig()
	cfg.Testdata.WorkRoot = filepath.Join(t.TempDir(), "work")
	return cfg
}

func deletedRefs(deleted []deletion) []string {
	refs := make([]string, len(deleted))
	for i, d := range deleted {
		refs[i] = d.ref
	}
	return refs
}

func TestTrialPreservesSuccessfulStderr(t *testing.T) {
	sb := &fakeExecution{runs: []runReply{{result: contract.RunResult{Status: contract.StatusOK, Stderr: "debug\n", Stdout: "answer\n"}}}}
	result := mustJudge(t, context.Background(), sb, judgeConfig(), trialRequest("python", contract.TestcaseSpec{Input: ""}), nil)
	if result.Verdict != contract.VerdictRAN || len(result.TestcaseResults) != 1 {
		t.Fatalf("unexpected result: %s", result.Verdict)
	}
	c := result.TestcaseResults[0]
	if c.Stderr == nil || c.Stderr.Excerpt != "debug\n" || c.Output == nil || c.Output.Excerpt != "answer\n" {
		t.Fatal("trial lost independent output streams")
	}
}

func TestTrialOutputPreservesRawByteCountsAcrossJSON(t *testing.T) {
	const stderr = "好\ufffd\xffrest"
	sb := &fakeExecution{runs: []runReply{{result: contract.RunResult{
		Status: contract.StatusOK, Stdout: "\xff", Stderr: stderr,
	}}}}
	result := mustJudge(t, context.Background(), sb, judgeConfig(), trialRequest("python", contract.TestcaseSpec{}), nil)
	wire, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	var decoded contract.JudgeResult
	if err := json.Unmarshal(wire, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Verdict != contract.VerdictRAN || len(decoded.TestcaseResults) != 1 {
		t.Fatalf("unexpected trial response: %s", wire)
	}
	tc := decoded.TestcaseResults[0]
	if tc.Output == nil || *tc.Output != (contract.Output{Bytes: 1, Truncated: true}) ||
		tc.Stderr == nil || *tc.Stderr != (contract.Output{Excerpt: "好\ufffd", Bytes: int64(len(stderr)), Truncated: true}) {
		t.Fatalf("incorrect output metadata: %s", wire)
	}
}

func TestEmptyTrialInputSurvivesSandboxWireEncoding(t *testing.T) {
	sb := &fakeExecution{runs: []runReply{{result: contract.RunResult{Status: contract.StatusOK}}}}
	result := mustJudge(t, context.Background(), sb, judgeConfig(), trialRequest("python", contract.TestcaseSpec{Input: ""}), nil)
	if result.Verdict != contract.VerdictRAN {
		t.Fatal(result.Verdict)
	}
	wire, err := json.Marshal(sb.calls[0])
	if err != nil {
		t.Fatal(err)
	}
	var decoded contract.RunSpec
	if err := json.Unmarshal(wire, &decoded); err != nil {
		t.Fatalf("sandbox rejects empty stdin: %v", err)
	}
	if decoded.Stdin != nil {
		t.Fatal("empty input must use EOF, not an empty file source object")
	}
}

// 删除 blob 失败不改变结论（store 过了保留期会清理），但必须留痕：
// 持续失败说明 sandbox 的 store 或连接出了问题。
func TestJudgeLogsFailedBlobDeleteWithoutChangingVerdict(t *testing.T) {
	var logs bytes.Buffer
	fake := &fakeExecution{runs: []runReply{runOK("answer\n")}, deleteErr: errors.New("store unavailable")}
	req := oneTestcaseRequest("python")
	req.SubmissionID = "s-42"
	result := mustJudge(t, context.Background(), fake, judgeConfig(), req, slog.New(slog.NewJSONHandler(&logs, nil)))
	if result.Verdict != contract.VerdictAC {
		t.Fatalf("删除失败改变了结论: %+v", result)
	}
	out := logs.String()
	if !strings.Contains(out, `"msg":"judge.blob.delete.failed"`) || !strings.Contains(out, "s-42") || !strings.Contains(out, "store unavailable") {
		t.Fatalf("删除失败没有留痕: %s", out)
	}
}

func mustJudge(t *testing.T, ctx context.Context, exec flow.Execution, cfg config.Settings, req contract.JudgeRequest, logger *slog.Logger) contract.JudgeResult {
	t.Helper()
	result, err := flow.Judge(ctx, exec, cfg, req, logger)
	if err != nil {
		t.Fatalf("unexpected judge error: %v", err)
	}
	return result
}

// 执行层队列满或池关闭（Unavailable）必须通过 error 透出给 HTTP 层返回 503，不能伪装成 VerdictSE。
func TestJudgePropagatesUnavailableFromCompileAndTestcase(t *testing.T) {
	t.Run("compile", func(t *testing.T) {
		fake := &fakeExecution{runs: []runReply{{err: pool.ErrBusy}}}
		_, err := flow.Judge(context.Background(), fake, judgeConfig(), oneTestcaseRequest("cpp"), nil)
		if !errors.Is(err, pool.ErrBusy) {
			t.Fatalf("err = %v, want pool.ErrBusy", err)
		}
	})
	t.Run("testcase", func(t *testing.T) {
		fake := &fakeExecution{runs: []runReply{compileOK(), {err: pool.ErrClosed}}}
		_, err := flow.Judge(context.Background(), fake, judgeConfig(), oneTestcaseRequest("cpp"), nil)
		if !errors.Is(err, pool.ErrClosed) {
			t.Fatalf("err = %v, want pool.ErrClosed", err)
		}
	})
}

type cancellingExecution struct {
	fakeExecution
	cancel context.CancelFunc
}

func (c *cancellingExecution) Run(ctx context.Context, spec contract.RunSpec) (contract.RunResult, error) {
	res, err := c.fakeExecution.Run(ctx, spec)
	c.cancel()
	return res, err
}

// 请求上下文取消后，测试点循环必须立即中止，不能继续遍历剩余测试点。
func TestJudgeStopsTestcaseLoopWhenContextCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	exec := &cancellingExecution{
		fakeExecution: fakeExecution{runs: []runReply{runOK("1\n"), runOK("2\n"), runOK("3\n")}},
		cancel:        cancel,
	}
	req := trialRequest("python",
		contract.TestcaseSpec{Input: "1\n", Expected: new("1\n")},
		contract.TestcaseSpec{Input: "2\n", Expected: new("2\n")},
		contract.TestcaseSpec{Input: "3\n", Expected: new("3\n")},
	)
	result, err := flow.Judge(ctx, exec, judgeConfig(), req, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Verdict != contract.VerdictSE || len(exec.calls) != 1 {
		t.Fatalf("verdict=%s calls=%d, want SE with 1 call", result.Verdict, len(exec.calls))
	}
}

// 编译失败（CE）只应读取 testdata.json 拿到指纹，不能下载或复制任何 .in/.out 测试点文件。
func TestJudgeCompileErrorDoesNotFetchTestcaseFiles(t *testing.T) {
	data := writeTestData(t, map[string][2]string{"1": {"input", "answer"}, "2": {"in2", "ans2"}})
	var metaFetches, fileFetches atomic.Int32
	fs := http.FileServer(http.Dir(data.location))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "testdata.json"):
			metaFetches.Add(1)
		case strings.HasSuffix(r.URL.Path, ".in") || strings.HasSuffix(r.URL.Path, ".out"):
			fileFetches.Add(1)
		}
		fs.ServeHTTP(w, r)
	}))
	defer srv.Close()

	req := contract.JudgeRequest{
		SubmissionID: "submission-ce", ProblemID: "problem-1", TestDataLocation: srv.URL,
		LanguageID: "cpp", Source: "int main(",
		Limits: contract.JudgeLimits{CPUNs: 1_000, MemoryBytes: 2_000},
	}
	failedCompile := runReply{result: contract.RunResult{Status: contract.StatusNonzeroExit, ExitCode: 1, Stderr: "error"}}
	result := mustJudge(t, context.Background(), &fakeExecution{runs: []runReply{failedCompile}}, submitConfig(t), req, nil)
	if result.Verdict != contract.VerdictCE || result.TestDataDigest != data.digest {
		t.Fatalf("verdict=%s digest=%q, want CE and %q", result.Verdict, result.TestDataDigest, data.digest)
	}
	if got := metaFetches.Load(); got != 1 {
		t.Fatalf("testdata.json fetches = %d, want 1", got)
	}
	if got := fileFetches.Load(); got != 0 {
		t.Fatalf("CE should not fetch .in/.out files: got %d fetches", got)
	}
}
