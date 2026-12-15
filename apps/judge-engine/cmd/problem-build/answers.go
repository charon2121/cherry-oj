package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/language"
)

const answersOnlyMode = "ANSWERS_ONLY"

var inputName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,123}$`)

// 标程任务单独解码，不能通过省略工具程序使完整验题静默降级。
type runnerAnswerInput struct {
	SchemaVersion   int                  `json:"schemaVersion"`
	StatementDigest string               `json:"statementDigest"`
	Mode            string               `json:"mode"`
	LanguageID      string               `json:"languageId"`
	Limits          contract.JudgeLimits `json:"limits"`
	Reference       runnerProgram        `json:"reference"`
	Cases           []struct {
		Name  string  `json:"name"`
		Input *string `json:"input"`
	} `json:"cases"`
}

func (wire runnerAnswerInput) prepare(root string) (buildInput, error) {
	id := wire.LanguageID
	input := buildInput{answersOnly: true, statement: sourceFile{path: "题面快照", sha256: wire.StatementDigest}, answerLanguage: id}
	if wire.SchemaVersion != 1 || wire.Mode != answersOnlyMode || !digestPattern.MatchString(wire.StatementDigest) || len(wire.Cases) < 1 || len(wire.Cases) > maxBuildCases {
		return input, errors.New("标程任务版本、模式、题面指纹或测试点数量无效")
	}
	lang, ok := language.Get(id)
	core := wire.Reference.SolutionSource != nil
	limits := wire.Limits
	if !ok || !languageIDPattern.MatchString(id) || (core && !lang.SupportsSolution()) ||
		limits.Validate() != nil || limits.ClockNs <= 0 || limits.ClockNs > 120_000_000_000 || limits.CPUNs > 10_000_000_000 || limits.MemoryBytes > 1<<30 {
		return input, fmt.Errorf("标程语言 %q 或运行限制无效", id)
	}
	reference, err := wire.Reference.program("标程", core)
	if err != nil {
		return input, err
	}
	if strings.TrimSpace(reference.submission().text) == "" {
		return input, errors.New("标程源码不能为空")
	}
	names := make(map[string]bool)
	for _, item := range wire.Cases {
		if !inputName.MatchString(item.Name) || names[item.Name] || item.Input == nil || len(*item.Input) > maxTrialBytes {
			return input, fmt.Errorf("测试点 %q 名称无效、重复、缺少输入或超过大小上限", item.Name)
		}
		names[item.Name] = true
		input.cases = append(input.cases, buildCase{name: item.Name, recipe: snapshotSource(item.Name, *item.Input)})
	}
	manifest, err := fingerprintFile(filepath.Join(root, id, "manifest.json"))
	if err != nil {
		return input, fmt.Errorf("标程语言 %s 的工具链不可用：%w", id, err)
	}
	input.languages = []languageBuild{{id: id, limits: limits, reference: reference, manifest: manifest}}
	return input, nil
}
