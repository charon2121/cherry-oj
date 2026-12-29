// 这些用例同时覆盖装配机制（默认值 → YAML → 环境变量 → 校验）与 judge 自己的策略字段。
// sandbox 段已不在本配置中，对应用例见 sandbox 包。
package config

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeYAML(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestDefaultIsValid(t *testing.T) {
	if err := Default().Validate(); err != nil {
		t.Fatalf("默认值自己就不合法: %v", err)
	}
}

func TestLoggingConfigFromYAMLAndEnv(t *testing.T) {
	p := writeYAML(t, "logging:\n  path: /var/log/yaml\n  level: DEBUG\n")
	t.Setenv("CHERRY_OJ_LOGGING_PATH", "/var/log/env")
	t.Setenv("CHERRY_OJ_LOGGING_LEVEL", "WARN")

	cfg, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Logging.Path != "/var/log/env" || cfg.Logging.Level != "WARN" {
		t.Errorf("logging=%+v", cfg.Logging)
	}
}

// 配置文件缺失不是错误：容器化部署常常只靠环境变量
func TestLoadWithoutFile(t *testing.T) {
	cfg, err := Load("")
	if err != nil {
		t.Fatalf("空路径应当直接用默认值: %v", err)
	}
	if cfg.Judge.HTTPAddr != Default().Judge.HTTPAddr {
		t.Errorf("httpAddr=%q", cfg.Judge.HTTPAddr)
	}

	if _, err := Load(filepath.Join(t.TempDir(), "不存在.yaml")); err != nil {
		t.Errorf("文件不存在应当回退到默认值，got %v", err)
	}
}

// YAML 只写要改的那几项，其余保持默认 —— 这是「不填 ≠ 填 0」的关键
func TestLoadPartialYAMLKeepsDefaults(t *testing.T) {
	p := writeYAML(t, `
judge:
  revealExpected: true
  testdata:
    workRoot: /data/testdata-work
`)
	cfg, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}

	if !cfg.Judge.RevealExpected {
		t.Error("revealExpected 没被 YAML 覆盖")
	}
	if cfg.Judge.Testdata.WorkRoot != "/data/testdata-work" {
		t.Errorf("testdata.workRoot=%q", cfg.Judge.Testdata.WorkRoot)
	}
	// 同一小节里没写的项也要保持默认
	if cfg.Judge.Testdata.MaxTotalBytes != Default().Judge.Testdata.MaxTotalBytes {
		t.Errorf("testdata.maxTotalBytes 被覆盖成了 %d", cfg.Judge.Testdata.MaxTotalBytes)
	}
	// 没写的项必须还是默认值，不能变成零值
	if cfg.Judge.ClockRatio != Default().Judge.ClockRatio {
		t.Errorf("clockRatio 被覆盖成了 %d，没写的项不该动", cfg.Judge.ClockRatio)
	}
	if cfg.Judge.Output.StdoutMaxBytes != Default().Judge.Output.StdoutMaxBytes {
		t.Errorf("stdoutMaxBytes 被覆盖成了 %d", cfg.Judge.Output.StdoutMaxBytes)
	}
}

func TestLoadDuration(t *testing.T) {
	p := writeYAML(t, "judge:\n  node:\n    heartbeatInterval: 30s\n")
	cfg, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Judge.Node.HeartbeatInterval.Std() != 30*time.Second {
		t.Errorf("heartbeatInterval=%s want 30s", cfg.Judge.Node.HeartbeatInterval)
	}
}

func TestStoreCapacitySharesTmpfsSize(t *testing.T) {
	path := writeYAML(t, "execution:\n  store:\n    maxTotalBytes: 134217728\n")
	cfg, err := Load(path)
	if err != nil || cfg.Execution.Store.MaxTotalBytes != 128<<20 {
		t.Fatalf("YAML capacity = %d, error = %v", cfg.Execution.Store.MaxTotalBytes, err)
	}
	for _, tt := range []struct {
		value string
		want  int64
	}{
		{"268435456", 256 << 20},
		{"65536k", 64 << 20},
		{"256m", 256 << 20},
		{"1g", 1 << 30},
		{"8589934591g", 8589934591 << 30},
		{"9223372036854775807", math.MaxInt64},
	} {
		t.Run(tt.value, func(t *testing.T) {
			t.Setenv("CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES", tt.value)
			cfg, err := Load(path)
			if err != nil {
				t.Fatal(err)
			}
			if got := cfg.Execution.Store.MaxTotalBytes; got != tt.want {
				t.Errorf("store capacity = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestStoreCapacityRejectsInvalidOrOverflowingSizes(t *testing.T) {
	for _, raw := range []string{"", "0", "-64m", "+64m", "064m", "63m", "64M", "64mb", "64.5m", "64 m",
		"9223372036854775808", "9007199254740992k", "8796093022208m", "8589934592g", "17179869185g"} {
		t.Run(raw, func(t *testing.T) {
			t.Setenv("CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES", raw)
			if _, err := Load(""); err == nil {
				t.Errorf("unexpectedly accepted store capacity %q", raw)
			}
		})
	}
}

func TestTmpfsUnitsApplyOnlyToStoreCapacityEnv(t *testing.T) {
	if _, err := Load(writeYAML(t, "execution:\n  store:\n    maxTotalBytes: 256m\n")); err == nil {
		t.Fatal("YAML must still use integer bytes")
	}
	for _, key := range []string{"CHERRY_OJ_EXECUTION_STORE_MAX_BLOB_BYTES", "CHERRY_OJ_JUDGE_TESTDATA_MAX_TOTAL_BYTES"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, "64m")
			if _, err := Load(""); err == nil {
				t.Errorf("%s unexpectedly accepted a size suffix", key)
			}
		})
	}
}

// 拼错的 key 必须报错。静默忽略的话，你会盯着「配置明明写了却不生效」查很久。
func TestLoadRejectsUnknownField(t *testing.T) {
	p := writeYAML(t, "judge:\n  reveaExpected: true\n") // 少了一个 l
	if _, err := Load(p); err == nil {
		t.Fatal("拼错的字段名应当报错，而不是被静默忽略")
	}
}

func TestEnvOverridesYAML(t *testing.T) {
	p := writeYAML(t, "judge:\n  clockRatio: 5\n  revealExpected: false\n")

	t.Setenv("CHERRY_OJ_JUDGE_CLOCK_RATIO", "7")
	t.Setenv("CHERRY_OJ_JUDGE_REVEAL_EXPECTED", "true")
	t.Setenv("CHERRY_OJ_JUDGE_TESTDATA_WORK_ROOT", "/srv/from-env")
	t.Setenv("CHERRY_OJ_JUDGE_TESTDATA_FETCH_TIMEOUT", "90s")
	t.Setenv("CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL", "25s")
	t.Setenv("CHERRY_OJ_JUDGE_COMPILE_CPU_NS", "999")

	cfg, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}

	if cfg.Judge.ClockRatio != 7 {
		t.Errorf("clockRatio=%d want 7（环境变量应当压过 YAML）", cfg.Judge.ClockRatio)
	}
	if !cfg.Judge.RevealExpected {
		t.Error("revealExpected 没被环境变量覆盖")
	}
	if cfg.Judge.Testdata.WorkRoot != "/srv/from-env" {
		t.Errorf("testdata.workRoot=%q", cfg.Judge.Testdata.WorkRoot)
	}
	if cfg.Judge.Testdata.FetchTimeout.Std() != 90*time.Second {
		t.Errorf("testdata.fetchTimeout=%s want 90s", cfg.Judge.Testdata.FetchTimeout)
	}
	if cfg.Judge.Node.HeartbeatInterval.Std() != 25*time.Second {
		t.Errorf("heartbeatInterval=%s want 25s", cfg.Judge.Node.HeartbeatInterval)
	}
	if cfg.Judge.Compile.CPUNs != 999 {
		t.Errorf("compile.cpuNs=%d", cfg.Judge.Compile.CPUNs)
	}
}

// 环境变量写错类型要报错，不能静默当成零值
func TestEnvBadValue(t *testing.T) {
	t.Setenv("CHERRY_OJ_JUDGE_CLOCK_RATIO", "十")
	if _, err := Load(""); err == nil {
		t.Fatal("非整数的 clockRatio 应当报错")
	}

	t.Setenv("CHERRY_OJ_JUDGE_CLOCK_RATIO", "10")
	t.Setenv("CHERRY_OJ_JUDGE_REVEAL_EXPECTED", "是")
	if _, err := Load(""); err == nil {
		t.Fatal("非布尔的 revealExpected 应当报错")
	}
}

func TestValidateRejectsInvalidConfiguration(t *testing.T) {
	tests := []struct {
		name  string
		mutIn func(*Config)
	}{
		{"clockRatio 为 0", func(c *Config) { c.Judge.ClockRatio = 0 }},
		{"编译墙钟超过执行硬界", func(c *Config) { c.Judge.Compile.ClockNs = MaxClockNs + 1 }},
		{"编译 CPU 超过执行硬界", func(c *Config) { c.Judge.Compile.CPUNs = int64(60*time.Second) + 1 }},
		{"编译内存超过执行硬界", func(c *Config) { c.Judge.Compile.MemoryBytes = (1 << 30) + 1 }},
		{"stdout 不足以容纳公开题答案", func(c *Config) { c.Judge.Output.StdoutMaxBytes = (1 << 20) - 1 }},
		{"stdout 超过执行硬界", func(c *Config) { c.Judge.Output.StdoutMaxBytes = (1 << 20) + 1 }},
		{"stderr 超过执行硬界", func(c *Config) { c.Judge.Output.StderrMaxBytes = (1 << 20) + 1 }},
		{"执行层并发为 0", func(c *Config) { c.Execution.Parallelism = 0 }},
		{"stdoutMaxBytes 为 0", func(c *Config) { c.Judge.Output.StdoutMaxBytes = 0 }},
		{"testdata.workRoot 为空", func(c *Config) { c.Judge.Testdata.WorkRoot = "" }},
		{"testdata.maxFileBytes 为 0", func(c *Config) { c.Judge.Testdata.MaxFileBytes = 0 }},
		{"testdata.maxTotalBytes 为 0", func(c *Config) { c.Judge.Testdata.MaxTotalBytes = 0 }},
		{"testdata.fetchTimeout 为 0", func(c *Config) { c.Judge.Testdata.FetchTimeout = 0 }},
		{"compile 全零", func(c *Config) { c.Judge.Compile = Compile{} }},
		{"日志目录为空", func(c *Config) { c.Logging.Path = "" }},
		{"日志级别非法", func(c *Config) { c.Logging.Level = "TRACE" }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := Default()
			tt.mutIn(&cfg)
			if err := cfg.Validate(); err == nil {
				t.Error("应当校验失败")
			}
		})
	}
}

// 默认不泄题 —— 商业部署直接用默认值就是安全的
func TestRevealExpectedDefaultsOff(t *testing.T) {
	if Default().Judge.RevealExpected {
		t.Error("revealExpected 默认必须是 false，教学场景自己打开")
	}
}

// 空白严格度是独立于比对算法的一档配置：checker 只管「检测到空白不一致」，
// 判 AC 还是 PE 由这里定。默认必须是宽松的——一个换行不该卡住新手。
func TestStrictWhitespaceDefaultsOff(t *testing.T) {
	if Default().Judge.StrictWhitespace {
		t.Error("strictWhitespace 默认应为 false")
	}
}

func TestStrictWhitespaceFromYAML(t *testing.T) {
	p := writeYAML(t, "judge:\n  strictWhitespace: true\n")
	cfg, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Judge.StrictWhitespace {
		t.Error("YAML 里写了 true 却没生效")
	}
}

func TestStrictWhitespaceFromEnv(t *testing.T) {
	t.Setenv("CHERRY_OJ_JUDGE_STRICT_WHITESPACE", "true")
	cfg, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Judge.StrictWhitespace {
		t.Error("环境变量没生效")
	}
}

// 示例配置文件必须能被加载且合法——否则它只是篇文档，不是可用的配置。
func TestExampleConfigLoads(t *testing.T) {
	cfg, err := Load("../../judge.example.yaml")
	if err != nil {
		t.Fatalf("示例配置加载失败: %v", err)
	}
	if cfg.Judge.StrictWhitespace {
		t.Errorf("示例配置的 strictWhitespace 应为 false")
	}
	if cfg.Judge.ClockRatio != 10 {
		t.Errorf("clockRatio=%d", cfg.Judge.ClockRatio)
	}
}

// 编译墙钟超过执行层硬界时，每次编译都会被执行器拒绝；启动时就要点明是哪两项冲突。
func TestCompileWallMustFitExecutionHardLimit(t *testing.T) {
	cfg := Default()
	cfg.Judge.Compile.ClockNs = MaxClockNs + 1
	err := cfg.Validate()
	if err == nil {
		t.Fatal("超过执行硬界的编译墙钟被接受")
	}
	for _, want := range []string{"compile.clockNs", "hard limit"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("错误信息 %q 没有点明 %q", err, want)
		}
	}
	cfg.Judge.Compile.ClockNs = MaxClockNs
	cfg.Judge.Compile.CPUNs = int64(60 * time.Second)
	if err := cfg.Validate(); err != nil {
		t.Fatalf("等于硬界仍被拒绝: %v", err)
	}
}
