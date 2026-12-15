package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"cherry-oj/judge-engine/internal/contract"
)

const answerFixture = `{
  "schemaVersion":1,"mode":"ANSWERS_ONLY","statementDigest":"0000000000000000000000000000000000000000000000000000000000000000",
  "languageId":"cpp","reference":{"source":"reference"},
  "limits":{"cpuNs":1000000000,"clockNs":3000000000,"memoryBytes":268435456},
  "cases":[{"name":"02","input":" 2 3\n"},{"name":"01","input":""}]
}`

func TestAnswerJob(t *testing.T) {
	for _, variant := range []string{"success", "core", "truncated", "runtime", "missing-input", "mixed", "duplicate", "unknown", "unsafe"} {
		t.Run(variant, func(t *testing.T) {
			root := t.TempDir()
			if err := os.Mkdir(filepath.Join(root, "cpp"), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(root, "cpp", "manifest.json"), []byte("{}"), 0600); err != nil {
				t.Fatal(err)
			}
			payload := answerFixture
			valid := false
			switch variant {
			case "missing-input":
				payload = strings.Replace(payload, ",\"input\":\"\"", "", 1)
			case "mixed":
				payload = strings.Replace(payload, "\"cases\"", "\"generatorSource\":\"fake\",\"cases\"", 1)
			case "duplicate":
				payload = strings.Replace(payload, "\"02\"", "\"01\"", 1)
			case "unknown":
				payload = strings.Replace(payload, answersOnlyMode, "OTHER", 1)
			case "unsafe":
				payload = strings.Replace(payload, "\"02\"", "\"../02\"", 1)
			case "core":
				valid = true
				payload = strings.Replace(payload, "\"source\":\"reference\"", "\"source\":\"driver\",\"solutionSource\":\"reference\"", 1)
			default:
				valid = true
			}
			path := filepath.Join(root, "input.json")
			if err := os.WriteFile(path, []byte(payload), 0600); err != nil {
				t.Fatal(err)
			}
			var calls atomic.Int32
			node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var req contract.JudgeRequest
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Mode != contract.ModeTrial || len(req.Testcases) != 2 || req.Testcases[0].Input != " 2 3\n" || req.Testcases[1].Input != "" || req.LanguageID != "cpp" {
					t.Errorf("bad request %+v: %v", req, err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if variant == "core" {
					if req.Source != "driver" || req.SolutionSource != "reference" {
						t.Errorf("CORE files %+v", req)
					}
				} else if req.Source != "reference" {
					t.Errorf("unexpected program %q", req.Source)
				}
				result := contract.JudgeResult{Verdict: contract.VerdictRAN}
				for i, c := range req.Testcases {
					row := contract.TestcaseResult{Idx: i + 1, Name: c.Name, Verdict: contract.VerdictRAN, Output: &contract.Output{Excerpt: "5\n", Bytes: 2, Truncated: variant == "truncated"}}
					if variant == "runtime" {
						row.Verdict = contract.VerdictRE
						result.Verdict = contract.VerdictRE
					}
					result.TestcaseResults = append(result.TestcaseResults, row)
				}
				if err := json.NewEncoder(w).Encode(result); err != nil {
					t.Error(err)
				}
			}))
			defer node.Close()
			out := filepath.Join(root, "out")
			err := runJob(t.Context(), []string{"-job", path, "-output", out, "-judge-url", node.URL, "-toolchain-root", root}, io.Discard)
			var result runnerResult
			readJobFile(t, out, "result.json", &result)
			if valid && calls.Load() != 1 || !valid && calls.Load() != 0 {
				t.Fatalf("unexpected judge calls: %d", calls.Load())
			}
			if variant != "success" && variant != "core" {
				if err == nil || result.Status != "FAILED" {
					t.Fatalf("expected failure %+v", result)
				}
				if _, err := os.Stat(filepath.Join(out, archiveName)); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("unexpected archive %v", err)
				}
				return
			}
			if err != nil || result.Mode != answersOnlyMode || result.Status != "SUCCEEDED" || len(result.Languages) != 1 || result.Languages[0].Status != "NOT_RUN" || result.Languages[0].Verdict != contract.VerdictRAN {
				t.Fatalf("answer result %+v %v", result, err)
			}
			report, err := os.ReadFile(filepath.Join(out, "report.txt"))
			if err != nil || !strings.Contains(string(report), "未独立验题") || strings.Contains(string(report), "验题通过") {
				t.Fatalf("report %s %v", report, err)
			}
			z, err := zip.OpenReader(filepath.Join(out, archiveName))
			if err != nil {
				t.Fatal(err)
			}
			defer z.Close()
			if len(z.File) != 4 {
				t.Fatalf("archive count %d", len(z.File))
			}
			for i, name := range []string{"02.in", "02.out", "01.in", "01.out"} {
				f := z.File[i]
				r, err := f.Open()
				if err != nil {
					t.Fatal(err)
				}
				content, err := io.ReadAll(r)
				if closeErr := r.Close(); closeErr != nil {
					t.Fatal(closeErr)
				}
				if err != nil || f.Name != name || string(content) != []string{" 2 3\n", "5\n", "", "5\n"}[i] {
					t.Fatalf("%q: %q %v", f.Name, content, err)
				}
			}
		})
	}
}
