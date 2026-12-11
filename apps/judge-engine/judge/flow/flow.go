package flow

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/config"
	"cherry-oj/judge-engine/judge/language"
	"cherry-oj/judge-engine/judge/testcase"
)

type unavailableError interface {
	Unavailable() bool
}

func isUnavailable(err error) bool {
	var target unavailableError
	return errors.As(err, &target) && target.Unavailable()
}

// Execution 是判题所需的进程内执行能力，包括运行命令和管理 blob 引用。
type Execution interface {
	Upload(context.Context, io.Reader) (string, error)
	Run(context.Context, contract.RunSpec) (contract.RunResult, error)
	Delete(context.Context, string) error
}

// Judge 完成一次判题并释放引用；请求及基础设施错误归为 SE。
// 执行层过载或已停止接单（实现 Unavailable() bool 的错误）通过 error 返回，由调用方按 503 处理。
// logger 记录不影响结论、但需要留痕的问题（如删除 blob 失败）；nil 使用 slog.Default。
func Judge(ctx context.Context, exec Execution, cfg config.Settings, req contract.JudgeRequest, logger *slog.Logger) (contract.JudgeResult, error) {
	return JudgeWithCache(ctx, exec, cfg, req, nil, logger)
}

// JudgeWithCache 与 Judge 行为一致，但在 submit 模式下通过 cache 按 digest 复用测试数据的本地副本。
// cache 为 nil 时退化为每次独立复制并在判完后删除临时目录。
func JudgeWithCache(ctx context.Context, exec Execution, cfg config.Settings, req contract.JudgeRequest, cache *testcase.Cache, logger *slog.Logger) (contract.JudgeResult, error) {
	if logger == nil {
		logger = slog.Default()
	}
	req.Testcases = slices.Clone(req.Testcases)
	job := judgment{execution: exec, config: cfg, request: req, cache: cache, log: logger}
	return job.run(ctx)
}

// judgment 只属于一次 Judge 调用。配置为值快照，源码和编译引用不能跨请求复用。
// 测试点输入的临时引用由 runTestcase 在每点结束时释放，不累积到整次判题结束；
// submit 模式下仅在 prepare 阶段读取元数据，待编译通过后再按缓存或本地副本加载测试点文件，
// 并在 close 里释放引用或删除临时目录。
type judgment struct {
	execution                Execution
	config                   config.Settings
	request                  contract.JudgeRequest
	cache                    *testcase.Cache
	language                 language.Language
	prepared                 *testcase.Prepared
	testData                 testcase.Set
	testDataDigest           string
	testcases                []testcase.TestCase
	clockNs                  int64
	sourceRef, executableRef string
	solutionRef              string // 仅 CORE：用户文件；ACM 为空
	log                      *slog.Logger
}

func (j *judgment) run(ctx context.Context) (contract.JudgeResult, error) {
	defer j.close(ctx)
	if err := j.prepare(ctx); err != nil {
		return systemError("%v", err), nil
	}
	result, err := j.judge(ctx)
	if err != nil {
		return contract.JudgeResult{}, err
	}
	result.TestDataDigest = j.testDataDigest
	return result, nil
}

// judge 编译并逐点运行；调用前 prepare 已经成功。
// submit 模式的测试点文件推迟到编译通过后再加载，避免 CE 请求浪费磁盘/网络 I/O。
func (j *judgment) judge(ctx context.Context) (contract.JudgeResult, error) {
	var early *contract.JudgeResult
	var err error
	j.executableRef, early, err = j.compile(ctx)
	if err != nil {
		return contract.JudgeResult{}, err
	}
	if early != nil {
		return *early, nil
	}
	if j.prepared != nil {
		j.testData, err = j.prepared.Load(ctx)
		if err != nil {
			return systemError("load testcases: %v", err), nil
		}
		j.testcases = j.testData.Testcases
		j.testDataDigest = j.testData.Digest
		if len(j.testcases) == 0 {
			return systemError("no testcases"), nil
		}
	}
	result := contract.JudgeResult{Verdict: contract.VerdictAC}
	for i, tc := range j.testcases {
		if err := ctx.Err(); err != nil {
			return systemError("judge cancelled: %v", err), nil
		}
		testcaseResult, err := j.runTestcase(ctx, i+1, tc)
		if err != nil {
			return contract.JudgeResult{}, err
		}
		result.TestcaseResults = append(result.TestcaseResults, testcaseResult)
		result.CPUNs = max(result.CPUNs, testcaseResult.CPUNs)
		result.MemoryBytes = max(result.MemoryBytes, testcaseResult.MemoryBytes)
		result.Verdict = worse(result.Verdict, testcaseResult.Verdict)
		if err := ctx.Err(); err != nil {
			return systemError("judge cancelled: %v", err), nil
		}
	}
	result.Score = scoreOf(result.Verdict)
	return result, nil
}

func (j *judgment) prepare(ctx context.Context) error {
	if j.request.Mode == "" {
		j.request.Mode = contract.ModeSubmit
	}
	if !j.request.Mode.IsValid() {
		return fmt.Errorf("invalid judge mode: %q", j.request.Mode)
	}
	if err := j.request.Limits.Validate(); err != nil {
		return fmt.Errorf("invalid judge limits: %v", err)
	}
	var ok bool
	j.language, ok = language.Get(j.request.LanguageID)
	if !ok {
		return fmt.Errorf("unknown language: %q", j.request.LanguageID)
	}
	if j.request.SolutionSource != "" && !j.language.SupportsSolution() {
		return fmt.Errorf("language %q does not accept a solution file", j.request.LanguageID)
	}
	var err error
	if j.request.Mode.UsesTestData() {
		prepared, err := testcase.Inspect(ctx, testcase.Options{
			WorkRoot:      j.config.Testdata.WorkRoot,
			Cache:         j.cache,
			MaxFileBytes:  j.config.Testdata.MaxFileBytes,
			MaxTotalBytes: j.config.Testdata.MaxTotalBytes,
			FetchTimeout:  j.config.Testdata.FetchTimeout.Std(),
		}, j.request.TestDataLocation)
		if err != nil {
			return fmt.Errorf("load testcases: %v", err)
		}
		if prepared.TestcaseCount == 0 {
			return fmt.Errorf("no testcases")
		}
		j.prepared = &prepared
		j.testDataDigest = prepared.Digest
	} else {
		j.testcases = testcase.FromSpecs(j.request.Testcases)
		if len(j.testcases) == 0 {
			return fmt.Errorf("no testcases")
		}
	}
	j.clockNs, err = effectiveClockNs(j.request.Limits, j.config.ClockRatio)
	if err != nil {
		return fmt.Errorf("calculate clock limit: %v", err)
	}
	// 请求可以显式指定墙钟，也可以经倍率得到更长的期限；超过执行层硬界的执行必然被拒绝，
	// 上传源码前就说清楚原因。
	if j.clockNs > config.MaxClockNs {
		return fmt.Errorf("execution clockNs (%d) exceeds the wall-clock hard limit (%d)", j.clockNs, config.MaxClockNs)
	}
	ref, err := j.execution.Upload(ctx, strings.NewReader(j.request.Source))
	if err != nil {
		return fmt.Errorf("upload source: %v", err)
	}
	if ref == "" {
		return fmt.Errorf("upload source: sandbox returned an empty ref")
	}
	j.sourceRef = ref
	if j.request.SolutionSource == "" {
		return nil
	}
	ref, err = j.execution.Upload(ctx, strings.NewReader(j.request.SolutionSource))
	if err != nil {
		return fmt.Errorf("upload solution: %v", err)
	}
	if ref == "" {
		return fmt.Errorf("upload solution: sandbox returned an empty ref")
	}
	j.solutionRef = ref
	return nil
}
func (j *judgment) close(ctx context.Context) {
	// 副本删不掉不影响结论，但持续失败会把磁盘占满，要留痕。
	if err := j.testData.Close(); err != nil {
		j.log.Warn("judge.testdata.cleanup.failed", "submissionId", j.request.SubmissionID, "error", err)
	}
	j.testData = testcase.Set{}
	if j.executableRef != "" {
		j.deleteRef(ctx, j.executableRef)
		j.executableRef = ""
	}
	if j.sourceRef != "" {
		j.deleteRef(ctx, j.sourceRef)
		j.sourceRef = ""
	}
	if j.solutionRef != "" {
		j.deleteRef(ctx, j.solutionRef)
		j.solutionRef = ""
	}
}

// deleteRef 用不随请求取消的上下文删除 blob。执行层会清理过期的 blob，
// 因此删除失败只记日志，判题结论照常返回。
func (j *judgment) deleteRef(ctx context.Context, ref string) {
	if err := j.execution.Delete(context.WithoutCancel(ctx), ref); err != nil {
		j.log.Warn("judge.blob.delete.failed", "submissionId", j.request.SubmissionID, "ref", ref, "error", err)
	}
}
