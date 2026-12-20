package contract

import "fmt"

// JudgeMode 决定「测试点从哪来」
type JudgeMode string

const (
	// ModeSubmit：正式提交。judge 按请求里的 testDataLocation 读取测试点（协议见 docs/protocols/testdata.md）。
	ModeSubmit JudgeMode = "submit"
	// ModeTrial：试运行。用请求里带的 testcases——题面样例（server 从库里取出内联发来）
	// 和用户自己敲的输入都走这条。
	ModeTrial JudgeMode = "trial"
)

func (m JudgeMode) IsValid() bool {
	switch m {
	case ModeSubmit, ModeTrial:
		return true
	default:
		return false
	}
}

// UsesTestData 报告这个模式是否按 testDataLocation 读取题目的测试数据。
func (m JudgeMode) UsesTestData() bool { return m == ModeSubmit }

// TestcaseSpec：一个测试点的输入，以及可选的期望输出。
// expected 缺省 = 只跑不比对（结果是 RAN，不是 AC/WA）。
type TestcaseSpec struct {
	Input    string  `json:"input"`
	Expected *string `json:"expected,omitempty"`
	Name     string  `json:"name,omitempty"` // 可选：原样回填到 TestcaseResult.Name
}

// JudgeLimits：本次判题的时空限制。
//
// 真源在 server 的题目表里，由 server 查库后随请求下发——judge 不猜，
// 也不从题目目录里读。这里只放「出题人定的」两项；墙钟倍率、输出上限
// 等属于判题机策略，由拿得到 JudgeConfig 的 flow 决定。
type JudgeLimits struct {
	CPUNs       int64 `json:"cpuNs"`             // 每个测试点的 CPU 时间上限
	MemoryBytes int64 `json:"memoryBytes"`       // 每个测试点的内存上限
	ClockNs     int64 `json:"clockNs,omitempty"` // 可选：墙钟上限；缺省按 CPUNs 推算
}

// Validate 检查限制是否可用。
// 零值必须挡在入口：CPUNs=0 会让每个测试点秒 TLE，MemoryBytes=0 会秒 MLE
func (l JudgeLimits) Validate() error {
	if l.CPUNs <= 0 {
		return fmt.Errorf("limits.cpuNs must be positive, got %d", l.CPUNs)
	}
	if l.MemoryBytes <= 0 {
		return fmt.Errorf("limits.memoryBytes must be positive, got %d", l.MemoryBytes)
	}
	if l.ClockNs < 0 {
		return fmt.Errorf("limits.clockNs must not be negative, got %d", l.ClockNs)
	}
	return nil
}

// JudgeRequest：判题请求
type JudgeRequest struct {
	SubmissionID     string         `json:"submissionId"`               // 只用于标识/对账，不参与判题逻辑
	ProblemID        string         `json:"problemId"`                  // 只用于日志/对账
	TestDataLocation string         `json:"testDataLocation,omitempty"` // 测试数据目录的地址；仅 mode=submit 使用
	LanguageID       string         `json:"languageId"`                 // 决定编译/运行怎么编排
	Source           string         `json:"source"`                     // ACM 为完整程序；CORE 为驱动文件
	SolutionSource   string         `json:"solutionSource,omitempty"`   // 仅 CORE：用户文件（前缀 + 用户代码），文件名由语言表决定
	Limits           JudgeLimits    `json:"limits"`                     // 环境相关绝对限制
	Mode             JudgeMode      `json:"mode,omitempty"`             // 缺省由 flow 兜底为 submit
	Testcases        []TestcaseSpec `json:"testcases,omitempty"`        // 仅 mode=trial
}

// Output：用户程序的输出，非 AC 时带回供排查。
//
// 注意 sandbox 侧已按 StdoutMaxBytes 截过一次，所以 Bytes 是 judge 实际
// 收到的字节数，不一定等于程序真实产出的长度。
type Output struct {
	Excerpt   string `json:"excerpt"`             // 前若干字节（判题机策略）
	Bytes     int64  `json:"bytes"`               // judge 收到的总字节数
	Truncated bool   `json:"truncated,omitempty"` // Excerpt 短于 Bytes
	Ref       string `json:"ref,omitempty"`       // 可选：完整内容的引用，MVP 可不填
}

// Diff：WA 时第一处不同的位置。
//
// ★ Want 填不填由判题机的运行配置决定（judge.revealExpected）：
// 商业 OJ 关掉，避免用户刷 WA 把题库答案拖走；教学场景打开，
// 让用户看到自己的输出和答案差在哪。关掉时只给 Line 和 Got。
type Diff struct {
	Line int    `json:"line"`           // 第一处不同的行号，从 1 起
	Got  string `json:"got,omitempty"`  // 该行用户输出；空 = 用户少输出了这一行
	Want string `json:"want,omitempty"` // 该行标准答案；revealExpected=false 时留空
}

// TestcaseResult：单个测试点的判题结果
type TestcaseResult struct {
	Idx         int     `json:"idx"`            // 本次判题中的序号，从 1 开始
	Name        string  `json:"name,omitempty"` // 测试点名：submit 取自文件名，trial 取自 TestcaseSpec.Name
	Verdict     Verdict `json:"verdict"`
	CPUNs       int64   `json:"cpuNs,omitempty"`
	MemoryBytes int64   `json:"memoryBytes,omitempty"`
	Message     string  `json:"message,omitempty"`
	Output      *Output `json:"output,omitempty"` // 非 AC 时带回
	Stderr      *Output `json:"stderr,omitempty"` // trial only
	Diff        *Diff   `json:"diff,omitempty"`   // 仅 WA 时
}

// JudgeResult：判题结果
type JudgeResult struct {
	Verdict     Verdict `json:"verdict"`
	CPUNs       int64   `json:"cpuNs,omitempty"`       // 各点最大值
	MemoryBytes int64   `json:"memoryBytes,omitempty"` // 各点峰值最大值
	Score       int     `json:"score"`
	Message     string  `json:"message,omitempty"` // 如 CE 的编译器输出
	// TestDataDigest 是 mode=submit 时本次实际读取的测试数据指纹（testdata.json 的 digest），
	// 用来追溯「这次拿哪份数据判的」；题目没有版本号，数据的身份只有它。
	TestDataDigest string `json:"testDataDigest,omitempty"`
	// TestcaseResults 的顺序即实际执行顺序，Idx 从 1 递增。
	// trial 模式下严格对应请求里的 Testcases[i]——调用方靠这个把结果对回去，judge 不得重排。
	TestcaseResults []TestcaseResult `json:"testcaseResults,omitempty"`
}
