// 直接驱动任务入口，核对冻结输入、两次判题请求与最终产物的一致性。
package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/testcase"
)

const generateFixture = `{
  "schemaVersion":1,"mode":"GENERATE_CASES","statementDigest":"0000000000000000000000000000000000000000000000000000000000000000",
  "generatorSource":"generator","languageId":"pypy","reference":{"source":"reference"},
  "limits":{"cpuNs":500000000,"clockNs":2000000000,"memoryBytes":134217728},
  "cases":[{"name":"Z.2","generatorInput":" seed\n"},{"name":"01","generatorInput":""}]
}`

func toolchains(t *testing.T, ids ...string) string {
	t.Helper()
	root := t.TempDir()
	for _, id := range ids {
		dir := filepath.Join(root, id)
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(id), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func TestGenerateCasesRejectsIncompleteOrMixedPlans(t *testing.T) {
	root := toolchains(t, "pypy", "cpp")
	if _, err := decodeJob(generateFixture, toolchains(t, "pypy")); err == nil {
		t.Fatal("缺少生成器工具链不应构建")
	}
	limit := strings.Repeat("题", maxTrialBytes/3) + "!"
	for _, test := range []struct{ name, field, value string }{
		{"no mode", `"mode":"GENERATE_CASES",`, ""},
		{"mixed mode", generateCasesMode, answersOnlyMode},
		{"no generator", `"generatorSource":"generator",`, ""},
		{"blank generator", `"generator"`, `"  "`},
		{"long generator", `"generator"`, `"` + limit + `!"`},
		{"long reference", `"reference"}`, `"` + limit + `!"}`},
		{"long recipe", `" seed\n"`, `"` + limit + `!"`},
		{"missing recipe", `,"generatorInput":""`, ""},
		{"null recipe", `"generatorInput":""`, `"generatorInput":null`},
		{"mixed fields", `"generatorInput":""`, `"generatorInput":"","input":""`},
		{"unknown field", `"generatorSource":`, `"oracleSource":"x","generatorSource":`},
		{"unsafe name", "Z.2", "../bad"},
		{"duplicate name", "Z.2", "01"},
		{"zero limit", "500000000", "0"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, err := decodeJob(strings.Replace(generateFixture, test.field, test.value, 1), root); err == nil {
				t.Fatal("不应接受无效方案")
			}
		})
	}
}

func TestGenerateCasesJob(t *testing.T) {
	for _, test := range []struct {
		name, failStage, failure string
	}{
		{name: "acm"},
		{name: "core"},
		{name: "byte limit"},
		{"generator truncated", "GENERATOR", "truncated"},
		{"generator oversized", "GENERATOR", "oversized"},
		{"generator invalid bytes", "GENERATOR", "invalid"},
		{"generator runtime", "GENERATOR", "runtime"},
		{"generator compilation", "GENERATOR", "compilation"},
		{"reference truncated", "ANSWERS", "truncated"},
		{"reference oversized", "ANSWERS", "oversized"},
		{"reference invalid bytes", "ANSWERS", "invalid"},
		{"reference runtime", "ANSWERS", "runtime"},
		{"reference compilation", "ANSWERS", "compilation"},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := toolchains(t, "cpp", "pypy")
			payload := generateFixture
			source, solution := "reference", ""
			if test.name == "core" {
				source, solution = "driver", "prefix\nreference"
				payload = strings.Replace(payload, `"source":"reference"`, `"source":"driver","solutionSource":"prefix\nreference"`, 1)
			}
			seed, input, answer := " seed\n", " 2 3\r\n", "5\n"
			if test.name == "byte limit" {
				seed = strings.Repeat("题", maxTrialBytes/3) + "!"
				payload = strings.Replace(payload, ` seed\n`, seed, 1)
				input, answer = seed, strings.Repeat("x", maxTrialBytes)
			}
			path, out := filepath.Join(root, "job.json"), filepath.Join(root, "out")
			if err := os.WriteFile(path, []byte(payload), 0o600); err != nil {
				t.Fatal(err)
			}
			var calls atomic.Int32
			node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var req contract.JudgeRequest
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Mode != contract.ModeTrial {
					t.Errorf("错误的试运行请求 %v", err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				stage, expected, output := "GENERATOR", seed, input
				if calls.Add(1) == 1 {
					limits := contract.JudgeLimits{CPUNs: 1_000_000_000, ClockNs: 3_000_000_000, MemoryBytes: 256 << 20}
					if req.LanguageID != "cpp" || req.Source != "generator" || req.SolutionSource != "" || req.Limits != limits {
						t.Error("生成器必须独立使用 C++ 和固定预算")
					}
				} else {
					stage, expected, output = "ANSWERS", input, answer
					limits := contract.JudgeLimits{CPUNs: 500_000_000, ClockNs: 2_000_000_000, MemoryBytes: 128 << 20}
					if req.LanguageID != "pypy" || req.Source != source || req.SolutionSource != solution || req.Limits != limits {
						t.Error("标程必须保留冻结语言、文件和预算")
					}
				}
				if !slices.Equal(req.Testcases, []contract.TestcaseSpec{{Name: "Z.2", Input: expected}, {Name: "01"}}) {
					t.Error("判题请求中的顺序或输入不匹配")
				}
				result := contract.JudgeResult{Verdict: contract.VerdictRAN}
				for i, value := range []string{output, ""} {
					row := contract.TestcaseResult{Idx: i + 1, Name: []string{"Z.2", "01"}[i], Verdict: contract.VerdictRAN}
					row.Output = &contract.Output{Excerpt: value, Bytes: int64(len(value))}
					if i == 1 && stage == test.failStage {
						switch test.failure {
						case "compilation":
							result = contract.JudgeResult{Verdict: contract.VerdictCE, Message: "private compiler message"}
						case "runtime":
							result.Verdict, row.Verdict = contract.VerdictRE, contract.VerdictRE
						case "truncated":
							row.Output.Truncated = true
						case "oversized":
							row.Output.Excerpt, row.Output.Bytes = strings.Repeat("x", maxTrialBytes+1), maxTrialBytes+1
						case "invalid":
							row.Output.Excerpt, row.Output.Bytes = "\xff", 1
						}
					}
					if result.Verdict != contract.VerdictCE {
						result.TestcaseResults = append(result.TestcaseResults, row)
					}
				}
				if err := json.NewEncoder(w).Encode(result); err != nil {
					t.Error(err)
				}
			}))
			defer node.Close()
			err := runJob(t.Context(), []string{"-job", path, "-output", out, "-judge-url", node.URL, "-toolchain-root", root}, io.Discard)
			var result runnerResult
			readJobFile(t, out, "result.json", &result)
			expectedCalls := int32(2)
			if test.failStage == "GENERATOR" {
				expectedCalls = 1
			}
			if calls.Load() != expectedCalls || result.Mode != generateCasesMode {
				t.Fatalf("判题调用次数 %d，结果模式 %q", calls.Load(), result.Mode)
			}
			if test.failure != "" {
				if err == nil || result.Status != "FAILED" || result.Stage != test.failStage || result.TestDataDigest != "" ||
					strings.Contains(result.Detail, "seed") || strings.Contains(result.Detail, "2 3") || strings.Contains(result.Detail, "private") {
					t.Fatalf("错误的失败结果 %+v", result)
				}
				if _, err := os.Stat(filepath.Join(out, archiveName)); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("失败后不应发布 ZIP %v", err)
				}
				return
			}
			empty := ""
			digest := testcase.DigestSpecs([]contract.TestcaseSpec{{Name: "Z.2", Input: input, Expected: &answer}, {Name: "01", Expected: &empty}})
			if err != nil || result.Status != "SUCCEEDED" || result.Stage != "EXPORT" || result.TestcaseCount != 2 || result.TestDataDigest != digest ||
				len(result.Languages) != 1 || result.Languages[0].LanguageID != "pypy" || result.Languages[0].Status != "NOT_RUN" || result.Languages[0].Verdict != contract.VerdictRAN {
				t.Fatalf("生成结果与冻结输入不符 %+v %v", result, err)
			}
			report, err := os.ReadFile(filepath.Join(out, "report.txt"))
			if err != nil || !strings.Contains(string(report), "未独立验题") || strings.Contains(string(report), "验题通过") {
				t.Fatalf("报告未区分生成和验题 %v", err)
			}
			z, err := zip.OpenReader(filepath.Join(out, archiveName))
			if err != nil {
				t.Fatal(err)
			}
			defer z.Close()
			for i, name := range []string{"Z.2.in", "Z.2.out", "01.in", "01.out"} {
				if len(z.File) != 4 || z.File[i].Name != name {
					t.Fatalf("归档中第 %d 个文件应为 %s", i+1, name)
				}
				content, err := fs.ReadFile(&z.Reader, name)
				if err != nil || string(content) != []string{input, answer, "", ""}[i] {
					t.Fatalf("候选文件 %s 内容不符 %v", name, err)
				}
			}
		})
	}
}
