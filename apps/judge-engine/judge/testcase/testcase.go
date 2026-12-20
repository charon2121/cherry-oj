package testcase

import (
	"cherry-oj/judge-engine/internal/contract"
	"io"
	"strings"
)

type Blob struct {
	Size int64                         // 文件大小（字节），0 = 未知
	Open func() (io.ReadCloser, error) // 打开文件
}

type TestCase struct {
	Name     string // "1" / "big-3"，submit 模式取自文件名；trial 模式留空
	Input    Blob
	Expected *Blob // nil = 只跑不比对（结果是 RAN）
}

// FromSpecs 把请求里内联的测试点转成同样的 TestCase，供 trial 模式用。
//
// 不返回 error：这里只是把内存里的字符串包一层，没有任何会失败的动作。
// 硬加一个恒为 nil 的 error，只会让每个调用点白写一次 if err != nil。
func FromSpecs(specs []contract.TestcaseSpec) []TestCase {
	testcases := make([]TestCase, 0, len(specs))
	for _, spec := range specs {
		c := TestCase{
			Name: spec.Name,
			Input: Blob{
				Size: int64(len(spec.Input)),
				Open: func() (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(spec.Input)), nil },
			},
		}
		// 显式空字符串也是标准答案，只有缺省时才跳过比对。
		if spec.Expected != nil {
			expected := *spec.Expected
			c.Expected = &Blob{
				Size: int64(len(expected)),
				Open: func() (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(expected)), nil },
			}
		}
		testcases = append(testcases, c)
	}
	return testcases
}
