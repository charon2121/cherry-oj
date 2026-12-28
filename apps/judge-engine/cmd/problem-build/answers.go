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

const (
	answersOnlyMode   = "ANSWERS_ONLY"
	generateCasesMode = "GENERATE_CASES"
)

var inputName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,123}$`)

type runnerReference struct {
	SchemaVersion   int                  `json:"schemaVersion"`
	StatementDigest string               `json:"statementDigest"`
	Mode            string               `json:"mode"`
	LanguageID      string               `json:"languageId"`
	Limits          contract.JudgeLimits `json:"limits"`
	Reference       runnerProgram        `json:"reference"`
}

// 两种任务分别解码，禁止把生成参数当作现成的测试输入。
type runnerAnswerInput struct {
	runnerReference
	Cases []struct {
		Name  string  `json:"name"`
		Input *string `json:"input"`
	} `json:"cases"`
}

type runnerGenerateInput struct {
	runnerReference
	GeneratorSource string `json:"generatorSource"`
	Cases           []struct {
		Name           string  `json:"name"`
		GeneratorInput *string `json:"generatorInput"`
	} `json:"cases"`
}

func (wire runnerReference) prepare(root string, count int) (buildInput, error) {
	id := wire.LanguageID
	input := buildInput{mode: wire.Mode, statement: sourceFile{path: "题面快照", sha256: wire.StatementDigest}, answerLanguage: id}
	if wire.SchemaVersion != 1 || !digestPattern.MatchString(wire.StatementDigest) || count < 1 || count > maxBuildCases {
		return input, errors.New("标程任务版本、模式、题面指纹或测试点数量无效")
	}
	lang, ok := language.Get(id)
	core := wire.Reference.SolutionSource != nil
	limits := wire.Limits
	if !ok || !contract.ValidLanguageID(id) || (core && !lang.SupportsSolution()) ||
		!validBuildLimits(limits) {
		return input, fmt.Errorf("标程语言 %q 或运行限制无效", id)
	}
	reference, err := wire.Reference.program("标程", core)
	if err != nil {
		return input, err
	}
	if strings.TrimSpace(reference.submission().text) == "" {
		return input, errors.New("标程源码不能为空")
	}
	manifest, err := fingerprintFile(filepath.Join(root, id, "manifest.json"))
	if err != nil {
		return input, fmt.Errorf("标程语言 %s 的工具链不可用：%w", id, err)
	}
	input.languages = []languageBuild{{id: id, limits: limits, reference: reference, manifest: manifest}}
	return input, nil
}

func (input *buildInput) addCase(names map[string]bool, name string, text *string) error {
	if !inputName.MatchString(name) || names[name] || text == nil || len(*text) > maxTrialBytes {
		return fmt.Errorf("第 %d 组测试点名称无效、重复、缺少输入或超过大小上限", len(input.cases)+1)
	}
	names[name] = true
	input.cases = append(input.cases, buildCase{name: name, recipe: snapshotSource(name, *text)})
	return nil
}

func (wire runnerAnswerInput) prepare(root string) (buildInput, error) {
	input, err := wire.runnerReference.prepare(root, len(wire.Cases))
	if err != nil {
		return input, err
	}
	names := make(map[string]bool)
	for _, item := range wire.Cases {
		if err := input.addCase(names, item.Name, item.Input); err != nil {
			return input, err
		}
	}
	return input, nil
}

func (wire runnerGenerateInput) prepare(root string) (buildInput, error) {
	input, err := wire.runnerReference.prepare(root, len(wire.Cases))
	if err != nil {
		return input, err
	}
	if err := input.setGenerator(root, wire.GeneratorSource); err != nil {
		return input, err
	}
	names := make(map[string]bool)
	for _, item := range wire.Cases {
		if err := input.addCase(names, item.Name, item.GeneratorInput); err != nil {
			return input, err
		}
	}
	return input, nil
}
