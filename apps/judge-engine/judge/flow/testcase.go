package flow

import (
	"context"
	"fmt"
	"io"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/language"
	"cherry-oj/judge-engine/judge/testcase"
)

func (j *judgment) runTestcase(ctx context.Context, idx int, tc testcase.TestCase) (contract.TestcaseResult, error) {
	exec, cfg, lang := j.execution, j.config, j.language
	limits, clockNs := j.request.Limits, j.clockNs
	executableRef := j.executableRef
	trial := j.request.Mode == contract.ModeTrial
	stdin, cleanup, err := j.stdinFor(ctx, tc.Input)
	if err != nil {
		return contract.TestcaseResult{
			Idx:     idx,
			Name:    tc.Name,
			Verdict: contract.VerdictSE,
			Message: fmt.Sprintf("prepare stdin: %v", err),
		}, nil
	}

	run, runErr := exec.Run(ctx, contract.RunSpec{
		Toolchain: lang.Name,
		Command:   lang.RunCommand(limits.MemoryBytes),
		Env:       lang.RunEnv,
		Inputs:    runInputs(lang, sourceInputs(lang, j.sourceRef, j.solutionRef), executableRef),
		Stdin:     stdin,
		Limits: contract.Limits{
			CPUNs:          limits.CPUNs,
			ClockNs:        clockNs,
			MemoryBytes:    limits.MemoryBytes,
			StdoutMaxBytes: cfg.Output.StdoutMaxBytes,
			StderrMaxBytes: cfg.Output.StderrMaxBytes,
		},
	})
	cleanup() // 循环内资源必须在本轮释放，不能 defer 到整个 Judge 返回。

	if runErr != nil {
		if isUnavailable(runErr) {
			return contract.TestcaseResult{}, fmt.Errorf("run sandbox command: %w", runErr)
		}
		return contract.TestcaseResult{
			Idx:     idx,
			Name:    tc.Name,
			Verdict: contract.VerdictSE,
			Message: fmt.Sprintf("run sandbox command: %v", runErr),
		}, nil
	}
	result := evalTestcase(idx, tc, run, cfg)
	if trial {
		result.Stderr = makeOutput(run.Stderr, cfg.OutputExcerptBytes)
	}
	return result, nil
}

// runInputs：编译型语言运行时只放编译产物，源码（含 CORE 的驱动文件与用户文件）不进运行沙箱；
// 解释型语言没有产物，源码文件全部要在。
func runInputs(lang language.Language, sources map[string]contract.FileSource, executableRef string) map[string]contract.FileSource {
	if lang.NeedsCompile() {
		return map[string]contract.FileSource{
			lang.CompiledArtifact: {Ref: executableRef},
		}
	}
	return sources
}

// sourceInputs：源码文件；CORE 时多一个用户文件，名字来自语言表，不来自请求。
func sourceInputs(lang language.Language, sourceRef, solutionRef string) map[string]contract.FileSource {
	inputs := map[string]contract.FileSource{lang.SourceName: {Ref: sourceRef}}
	if solutionRef != "" {
		inputs[lang.SolutionName] = contract.FileSource{Ref: solutionRef}
	}
	return inputs
}

func (j *judgment) stdinFor(ctx context.Context, input testcase.Blob) (*contract.FileSource, func(), error) {
	exec, inlineThreshold := j.execution, j.config.InlineThresholdBytes
	rc, err := input.Open()
	if err != nil {
		return nil, func() {}, err
	}
	defer rc.Close()

	if input.Size <= inlineThreshold {
		body, err := io.ReadAll(rc)
		if err != nil {
			return nil, func() {}, err
		}
		// 空文本经 omitempty 会变成非法的 {}；省略 stdin 让执行器直接读到 EOF。
		if len(body) == 0 {
			return nil, func() {}, nil
		}
		return &contract.FileSource{Text: string(body)}, func() {}, nil
	}

	ref, err := exec.Upload(ctx, rc)
	if err != nil {
		return nil, func() {}, err
	}
	if ref == "" {
		return nil, func() {}, fmt.Errorf("sandbox returned an empty stdin ref")
	}
	cleanup := func() { j.deleteRef(ctx, ref) }
	return &contract.FileSource{Ref: ref}, cleanup, nil
}
