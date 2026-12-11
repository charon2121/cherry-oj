package judge

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"time"

	"cherry-oj/judge-engine/execution"
	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/internal/platform/tracing"
	"cherry-oj/judge-engine/judge/api"
	judgeconfig "cherry-oj/judge-engine/judge/config"
	"cherry-oj/judge-engine/judge/flow"
	"cherry-oj/judge-engine/judge/language"
	"cherry-oj/judge-engine/judge/node"
	"cherry-oj/judge-engine/judge/node/preflight"
	"cherry-oj/judge-engine/judge/testcase"
)

// 判题 HTTP 服务的连接防护期限；不含写期限，理由见 Run。
const (
	httpReadHeaderTimeout = 5 * time.Second
	httpIdleTimeout       = 30 * time.Second
	httpMaxHeaderBytes    = 16 << 10
)

// 启动冒烟的运行限制：冒烟程序很小，给足余量是为了不把 JVM 一类的启动开销误判成失败。
const (
	smokeTimeout     = 2 * time.Minute
	smokeCPUNs       = int64(5 * time.Second)
	smokeMemoryBytes = int64(512 << 20)
)

type admissionError string

func (e admissionError) Error() string     { return string(e) }
func (e admissionError) Unavailable() bool { return true }

var (
	errJudgeBusy = admissionError("judge queue is full")
	errTrialBusy = admissionError("trial queue is full")
)

// admission 在 /judge 入口做请求级并发准入：避免已进入测试点循环的正式提交在中途撞队满，
// 并在多容量配置下限制 trial 最多占用总容量的一半，为正式判题保留保底容量。
type admission struct {
	total chan struct{}
	trial chan struct{}
}

func newAdmission(totalCap int) *admission {
	if totalCap < 1 {
		totalCap = 1
	}
	trialCap := 1
	if totalCap >= 2 {
		trialCap = totalCap / 2
	}
	return &admission{
		total: make(chan struct{}, totalCap),
		trial: make(chan struct{}, trialCap),
	}
}

func (a *admission) admit(mode contract.JudgeMode) (func(), error) {
	if mode == contract.ModeTrial {
		select {
		case a.trial <- struct{}{}:
		default:
			return nil, errTrialBusy
		}
		select {
		case a.total <- struct{}{}:
		default:
			<-a.trial
			return nil, errJudgeBusy
		}
		return func() { <-a.total; <-a.trial }, nil
	}
	select {
	case a.total <- struct{}{}:
		return func() { <-a.total }, nil
	default:
		return nil, errJudgeBusy
	}
}

// judgeService 把 HTTP API 的单次判题入口接到判题编排。
// 它通过 flow.Execution 使用执行层，API 层只接触判题入口。
type judgeService struct {
	execution flow.Execution
	config    judgeconfig.Settings
	admission *admission
	cache     *testcase.Cache
	logger    *slog.Logger
}

func (s *judgeService) Judge(ctx context.Context, req contract.JudgeRequest) (contract.JudgeResult, error) {
	if s.admission != nil {
		release, err := s.admission.admit(req.Mode)
		if err != nil {
			s.logger.Warn("judge.request.rejected", "submissionId", req.SubmissionID, "mode", req.Mode, "error", err)
			return contract.JudgeResult{}, err
		}
		defer release()
	}
	result, err := flow.JudgeWithCache(ctx, s.execution, s.config, req, s.cache, s.logger)
	if err != nil {
		s.logger.Warn("judge.request.unavailable", "submissionId", req.SubmissionID, "mode", req.Mode, "error", err)
		return contract.JudgeResult{}, err
	}
	if result.Verdict == contract.VerdictSE {
		// SE 是平台自己的问题（执行层不可用、测试数据损坏……），原因只写在响应的 message 里；
		// 不在这里留痕，排查就只能去调用方翻响应。WA、TLE 等正常结论不记。
		s.logger.Warn("judge.result.system_error", "submissionId", req.SubmissionID,
			"problemId", req.ProblemID, "testDataLocation", req.TestDataLocation, "reason", systemErrorReason(result))
	}
	return result, nil
}

// systemErrorReason 取整次判题的 message；为空时取第一个判成 SE 的测试点的 message。
func systemErrorReason(r contract.JudgeResult) string {
	if r.Message != "" {
		return r.Message
	}
	for _, c := range r.TestcaseResults {
		if c.Verdict == contract.VerdictSE {
			return fmt.Sprintf("case %d: %s", c.Idx, c.Message)
		}
	}
	return ""
}

// Run 启动判题服务并在 ctx 取消后收尾。配置加载、日志初始化与信号监听由调用方完成，
// 使本函数不依赖进程级状态，测试可以直接驱动它。
func Run(ctx context.Context, cfg Config, logger *slog.Logger) (result error) {
	engine, err := execution.Open(cfg.Execution, logger)
	if err != nil {
		logger.Error("process.execution.init.failed", "error", err)
		return err
	}
	defer func() {
		if err := engine.Close(); err != nil {
			logger.Error("process.execution.close.failed", "error", err)
			result = errors.Join(result, err)
		}
	}()
	var declaredLanguages []string
	if cfg.Judge.Node.Enabled {
		checkCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		declaredLanguages, err = preflight.Check(checkCtx, cfg.Judge, engine)
		cancel()
		if err != nil {
			logger.Error("judge.node.preflight.failed", "error", err)
			return err
		}
	}
	// 测试数据的本地副本放在这个进程独占的目录里；先清掉上一个进程崩溃时遗留的副本。
	if err := testcase.PrepareWorkRoot(cfg.Judge.Testdata.WorkRoot); err != nil {
		logger.Error("process.testdata.init.failed", "error", err)
		return err
	}
	service := &judgeService{
		execution: engine,
		config:    cfg.Judge,
		admission: newAdmission(cfg.Execution.Parallelism + cfg.Execution.QueueSize),
		cache:     testcase.NewCache(testcase.CacheOptions{}),
		logger:    logger,
	}
	handler := api.New(service).Handler()
	var judgeNode *node.Node
	if cfg.Judge.Node.Enabled {
		smokeCtx, cancel := context.WithTimeout(ctx, smokeTimeout)
		err = smokeLanguages(smokeCtx, engine, cfg.Judge, declaredLanguages, logger)
		cancel()
		if err != nil {
			logger.Error("judge.node.language.smoke.failed", "error", err)
			return err
		}
		judgeNode, err = node.New(cfg.Judge, declaredLanguages, logger)
		if err != nil {
			logger.Error("judge.node.init.failed", "error", err)
			return err
		}
	}
	// 只限制读请求头与空闲连接：一次判题（编译加逐点运行）可能持续数分钟，不能设写期限。
	srv := &http.Server{
		Addr:              cfg.Judge.HTTPAddr,
		Handler:           tracing.Middleware(logger, handler),
		ReadHeaderTimeout: httpReadHeaderTimeout,
		IdleTimeout:       httpIdleTimeout,
		MaxHeaderBytes:    httpMaxHeaderBytes,
	}

	// Bind before advertising the endpoint: an occupied port must never create an online node.
	listener, err := net.Listen("tcp", cfg.Judge.HTTPAddr)
	if err != nil {
		logger.Error("process.listen.failed", "error", err)
		return err
	}
	defer listener.Close()

	var runNode func(context.Context)
	if judgeNode != nil {
		runNode = judgeNode.Run
	}
	logger.Info("process.started", "event", "process.started", "http_addr", cfg.Judge.HTTPAddr,
		"isolation", cfg.Execution.Backend)
	return serve(ctx, srv, listener, runNode, engine.Stopped(), logger)
}

// smokeLanguages 用每门声明语言的冒烟程序走一遍真实的判题流程（编译加运行），任何一门没跑通就拒绝上线。
// 悄悄少声明一门看起来更"可用"，但那门语言的标定与提交会一直找不到节点，比起不来更难发现。
func smokeLanguages(ctx context.Context, execution flow.Execution, settings judgeconfig.Settings, languages []string, logger *slog.Logger) error {
	for _, id := range languages {
		lang, ok := language.Get(id)
		if !ok {
			return fmt.Errorf("language %s is not registered", id)
		}
		result, err := flow.Judge(ctx, execution, settings, contract.JudgeRequest{
			SubmissionID: "preflight-smoke-" + id,
			ProblemID:    "preflight-smoke",
			LanguageID:   id,
			Source:       lang.Smoke,
			Mode:         contract.ModeTrial,
			Testcases:    []contract.TestcaseSpec{{Input: language.SmokeInput}},
			Limits:       contract.JudgeLimits{CPUNs: smokeCPUNs, MemoryBytes: smokeMemoryBytes},
		}, logger)
		if err != nil {
			return fmt.Errorf("language %s smoke unavailable: %w", id, err)
		}
		if result.Verdict != contract.VerdictRAN {
			return fmt.Errorf("language %s smoke failed: %s %s", id, result.Verdict, systemErrorReason(result))
		}
		logger.Info("judge.node.language.smoke.passed", "language", id)
	}
	return nil
}

// 服务异常退出与外部取消都必须结束心跳；等待之前先取消本服务拥有的生命周期。
//
// 执行层停止接单（stopped 关闭）也结束服务：回收未确认意味着这台节点已经不能安全执行，
// 以失败退出、停止心跳，比继续在线把每次提交都判成 SE 更早暴露问题。
func serve(ctx context.Context, srv *http.Server, listener net.Listener, runNode func(context.Context), stopped <-chan struct{}, logger *slog.Logger) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	if runNode != nil {
		done := make(chan struct{})
		go func() { defer close(done); runNode(ctx) }()
		defer func() { stop(); <-done }()
	}

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- srv.Serve(listener)
	}()

	var exitErr error
	select {
	case <-ctx.Done():
	case <-stopped:
		exitErr = errors.New("execution layer stopped accepting work: reclaim was not confirmed")
		logger.Error("process.execution.stopped", "event", "process.execution.stopped", "error", exitErr)
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			logger.Error("process.serve.failed", "event", "process.serve.failed", "error", err)
			exitErr = err
		}
	}
	stop()
	logger.Info("process.stopping", "event", "process.stopping")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("process.shutdown.failed", "event", "process.shutdown.failed", "error", err)
		exitErr = errors.Join(exitErr, err)
	}
	return exitErr
}
