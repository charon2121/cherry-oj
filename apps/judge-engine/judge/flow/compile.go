package flow

import (
	"context"
	"fmt"

	"cherry-oj/judge-engine/internal/contract"
)

// compile 返回编译产物 ref。解释型语言不编译，ref 为空；若判题应当提前结束，
// early 带着已经区分好 CE / SE 的结果；执行层过载或已关闭时通过 err 返回。
func (j *judgment) compile(ctx context.Context) (ref string, early *contract.JudgeResult, err error) {
	exec, cfg, lang := j.execution, j.config, j.language
	if !lang.NeedsCompile() {
		return "", nil, nil
	}

	run, runErr := exec.Run(ctx, contract.RunSpec{
		Toolchain: lang.Name,
		Command:   lang.CompileCommand(cfg.Compile.MemoryBytes),
		Inputs:    sourceInputs(lang, j.sourceRef, j.solutionRef),
		Artifacts: []string{lang.CompiledArtifact},
		Limits:    compileLimits(cfg),
	})
	if runErr != nil {
		if isUnavailable(runErr) {
			return "", nil, fmt.Errorf("compile request: %w", runErr)
		}
		result := systemError("compile request: %v", runErr)
		return "", &result, nil
	}

	switch run.Status {
	case contract.StatusOK:
		ref = run.Artifacts[lang.CompiledArtifact]
		if ref == "" {
			result := systemError("compile succeeded without artifact %q", lang.CompiledArtifact)
			return "", &result, nil
		}
		return ref, nil, nil

	case contract.StatusWorkspaceError, contract.StatusInternalError:
		message := run.Error
		if message == "" {
			message = fmt.Sprintf("sandbox returned %s while compiling", run.Status)
		}
		result := systemError("compile infrastructure failure: %s", message)
		return "", &result, nil

	case contract.StatusTimeLimitExceeded,
		contract.StatusMemoryLimitExceeded,
		contract.StatusOutputLimitExceeded,
		contract.StatusNonzeroExit,
		contract.StatusSignalled:
		message := run.Stderr
		if message == "" {
			message = run.Error
		}
		result := contract.JudgeResult{
			Verdict: contract.VerdictCE,
			Message: firstN(message, cfg.MessageExcerptBytes),
		}
		return "", &result, nil

	default:
		result := systemError("unknown sandbox status while compiling: %q", run.Status)
		return "", &result, nil
	}
}
