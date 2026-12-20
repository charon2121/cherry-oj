package config

import (
	"fmt"
	"time"

	"cherry-oj/judge-engine/execution/backend"
)

// Validate 把「配错了」挡在启动时，而不是让它伪装成一个合理的判题结论。
//
// 这条教训在这个项目里反复出现：limits 的 cpuNs=0 会让每道题秒 TLE，
// 而返回的结果看起来完全正常。配置也一样——宁可起不来，也别悄悄跑错。
func (c Config) Validate() error {
	if err := c.Logging.Validate(); err != nil {
		return err
	}
	j := c.Judge
	if err := j.Node.Validate(); err != nil {
		return err
	}
	if j.HTTPAddr == "" {
		return fmt.Errorf("judge.httpAddr must not be empty")
	}
	if err := c.Execution.Validate("execution"); err != nil {
		return err
	}
	if j.Testdata.WorkRoot == "" {
		return fmt.Errorf("judge.testdata.workRoot must not be empty")
	}
	if j.Testdata.MaxFileBytes <= 0 || j.Testdata.MaxTotalBytes <= 0 {
		return fmt.Errorf("judge.testdata.maxFileBytes and maxTotalBytes must be positive, got %d and %d",
			j.Testdata.MaxFileBytes, j.Testdata.MaxTotalBytes)
	}
	if j.Testdata.FetchTimeout <= 0 {
		return fmt.Errorf("judge.testdata.fetchTimeout must be positive, got %s", j.Testdata.FetchTimeout)
	}
	if j.ClockRatio <= 0 {
		return fmt.Errorf("judge.clockRatio must be positive, got %d", j.ClockRatio)
	}
	if j.InlineThresholdBytes < 0 {
		return fmt.Errorf("judge.inlineThresholdBytes must not be negative, got %d", j.InlineThresholdBytes)
	}
	if j.OutputExcerptBytes < 0 {
		return fmt.Errorf("judge.outputExcerptBytes must not be negative, got %d", j.OutputExcerptBytes)
	}
	if j.MessageExcerptBytes < 0 {
		return fmt.Errorf("judge.messageExcerptBytes must not be negative, got %d", j.MessageExcerptBytes)
	}
	// 公开题允许 1 MiB 的答案，stdout 必须完整容纳且不能超过执行器单路上限。
	if j.Output.StdoutMaxBytes != backend.MaxStreamBytes {
		return fmt.Errorf("judge.output.stdoutMaxBytes must be %d, got %d", backend.MaxStreamBytes, j.Output.StdoutMaxBytes)
	}
	if j.Output.StderrMaxBytes <= 0 || j.Output.StderrMaxBytes > backend.MaxStreamBytes {
		return fmt.Errorf("judge.output.stderrMaxBytes must be in [1, %d], got %d", backend.MaxStreamBytes, j.Output.StderrMaxBytes)
	}
	if j.Compile.CPUNs <= 0 || j.Compile.MemoryBytes <= 0 || j.Compile.ClockNs <= 0 {
		return fmt.Errorf("all three judge.compile values must be positive, got %+v", j.Compile)
	}
	if err := CheckExecutionBounds(j.Compile.CPUNs, j.Compile.ClockNs, j.Compile.MemoryBytes); err != nil {
		return fmt.Errorf("judge.compile.%w", err)
	}
	return nil
}

// CheckExecutionBounds 在节点启动和派发前检查单次执行资源上限。
func CheckExecutionBounds(cpuNs, clockNs, memoryBytes int64) error {
	if clockNs > MaxClockNs {
		return fmt.Errorf("clockNs (%s) exceeds the execution wall-clock hard limit (%s)",
			time.Duration(clockNs), time.Duration(MaxClockNs))
	}
	if cpuNs > backend.MaxCPUNs {
		return fmt.Errorf("cpuNs (%d) exceeds the execution hard limit (%d)", cpuNs, backend.MaxCPUNs)
	}
	if memoryBytes > backend.MaxMemoryBytes {
		return fmt.Errorf("memoryBytes (%d) exceeds the execution hard limit (%d)", memoryBytes, backend.MaxMemoryBytes)
	}
	return nil
}
