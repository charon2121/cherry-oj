package testcase_test

import (
	"io"
	"testing"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/testcase"
)

// read 打开一个 Blob 并读完，失败直接 Fatal。
func read(t *testing.T, b testcase.Blob) string {
	t.Helper()
	rc, err := b.Open()
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer rc.Close()
	got, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	return string(got)
}

func TestFromSpecs(t *testing.T) {
	specs := []contract.TestcaseSpec{
		{Input: "1 2\n", Expected: new("3\n"), Name: "样例1"},
		{Input: "-5 8\n", Expected: new("3\n"), Name: "样例2"},
	}
	testcases := testcase.FromSpecs(specs)
	if len(testcases) != 2 {
		t.Fatalf("测试点数 = %d, want 2", len(testcases))
	}

	for i, spec := range specs {
		c := testcases[i]
		if c.Name != spec.Name {
			t.Errorf("testcases[%d].Name = %q, want %q", i, c.Name, spec.Name)
		}
		if got := read(t, c.Input); got != spec.Input {
			t.Errorf("testcases[%d] input = %q, want %q", i, got, spec.Input)
		}
		if c.Input.Size != int64(len(spec.Input)) {
			t.Errorf("testcases[%d].Input.Size = %d, want %d", i, c.Input.Size, len(spec.Input))
		}
		if c.Expected == nil {
			t.Fatalf("testcases[%d].Expected 不该为 nil", i)
		}
		if got := read(t, *c.Expected); got != *spec.Expected {
			t.Errorf("testcases[%d] expected = %q, want %q", i, got, *spec.Expected)
		}
	}
}

// ★ 每个测试点的闭包必须捕获自己那一份数据。
// 循环变量捕获写错的话，所有测试点都会读到最后一条 —— 而且「能跑通」，
// 只是每个点判的都是同一份输入，结论看起来还挺合理。
func TestFromSpecsClosuresAreIndependent(t *testing.T) {
	testcases := testcase.FromSpecs([]contract.TestcaseSpec{
		{Input: "first\n", Expected: new("1\n")},
		{Input: "second\n", Expected: new("2\n")},
		{Input: "third\n", Expected: new("3\n")},
	})
	// 倒着读，避免「碰巧按顺序读才对」
	for i := len(testcases) - 1; i >= 0; i-- {
		want := []string{"first\n", "second\n", "third\n"}[i]
		if got := read(t, testcases[i].Input); got != want {
			t.Errorf("testcases[%d] input = %q, want %q", i, got, want)
		}
	}
}

// expected 缺省 = 只跑不比对（RAN），Expected 必须是 nil。
// 契约里 TestcaseSpec.expected 是 omitempty，「缺省则该点不跑 checker」。
func TestFromSpecsOmittedExpectedIsNil(t *testing.T) {
	testcases := testcase.FromSpecs([]contract.TestcaseSpec{
		{Input: "1 2\n"}, // 用户只想看看程序输出什么，没给答案
	})
	if len(testcases) != 1 {
		t.Fatalf("测试点数 = %d", len(testcases))
	}
	if testcases[0].Expected != nil {
		t.Errorf("expected 缺省时 Expected 应为 nil（表示只跑不比对），"+
			"得到一个 Size=%d 的 Blob —— 会被当成「答案是空字符串」，"+
			"于是有输出的程序全判 WA", testcases[0].Expected.Size)
	}
}

func TestFromSpecsEmptyInput(t *testing.T) {
	testcases := testcase.FromSpecs(nil)
	if len(testcases) != 0 {
		t.Errorf("got %d testcases, want 0", len(testcases))
	}
}
