package config

import (
	"fmt"
	"os"
	"reflect"
	"strconv"
	"strings"
	"time"
)

// applyEnv 用环境变量覆盖已加载的配置。
//
// 变量名由 yaml 路径推出来，全大写、下划线分隔：
//
//	judge.testdata.workRoot   → CHERRY_OJ_JUDGE_TESTDATA_WORK_ROOT
//	judge.compile.cpuNs       → CHERRY_OJ_JUDGE_COMPILE_CPU_NS
//	execution.store.maxTotalBytes → CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES
//
// 名字是**算出来的**，不是手写一张映射表——加一个配置项不用记得同步改两处。
func applyEnv(cfg any) error {
	return walk(reflect.ValueOf(cfg).Elem(), EnvPrefix)
}

func walk(v reflect.Value, prefix string) error {
	t := v.Type()
	for i := range t.NumField() {
		field := t.Field(i)
		tag := field.Tag.Get("yaml")
		if tag == "" || tag == "-" {
			continue
		}
		name := prefix + "_" + camelToUpperSnake(strings.Split(tag, ",")[0])
		fv := v.Field(i)

		// 嵌套结构体（Duration 除外，它虽是具名类型但要当标量处理）
		if fv.Kind() == reflect.Struct && fv.Type() != reflect.TypeOf(Duration(0)) {
			if err := walk(fv, name); err != nil {
				return err
			}
			continue
		}

		raw, ok := os.LookupEnv(name)
		if !ok {
			continue
		}
		if err := setScalar(fv, raw, field.Tag.Get("env")); err != nil {
			return fmt.Errorf("environment variable %s=%q: %w", name, raw, err)
		}
	}
	return nil
}

func setScalar(fv reflect.Value, raw, format string) error {
	// Duration 单独处理：接受 "60s" 这种人类写法
	if fv.Type() == reflect.TypeOf(Duration(0)) {
		d, err := time.ParseDuration(raw)
		if err != nil {
			return fmt.Errorf("should be a duration such as \"60s\": %w", err)
		}
		fv.Set(reflect.ValueOf(Duration(d)))
		return nil
	}

	switch fv.Kind() {
	case reflect.Slice:
		// 只支持字符串列表，写法是逗号分隔（例如 "cpp,c"）。空项一律拒绝：
		// "cpp,," 多半是拼写错误，悄悄丢掉会让配置和意图对不上。
		if fv.Type().Elem().Kind() != reflect.String {
			return fmt.Errorf("unsupported list element type %s", fv.Type().Elem().Kind())
		}
		parts := strings.Split(raw, ",")
		list := reflect.MakeSlice(fv.Type(), 0, len(parts))
		for _, part := range parts {
			item := strings.TrimSpace(part)
			if item == "" {
				return fmt.Errorf("should be a comma-separated list without empty items")
			}
			list = reflect.Append(list, reflect.ValueOf(item).Convert(fv.Type().Elem()))
		}
		fv.Set(list)
	case reflect.String:
		fv.SetString(raw)
	case reflect.Bool:
		b, err := strconv.ParseBool(raw)
		if err != nil {
			return fmt.Errorf("should be true/false: %w", err)
		}
		fv.SetBool(b)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		n, err := parseEnvInt(raw, format)
		if err != nil {
			if format == "bytes" {
				return fmt.Errorf("expected positive bytes with optional k, m or g suffix: %w", err)
			}
			return fmt.Errorf("should be an integer: %w", err)
		}
		if fv.OverflowInt(n) {
			return fmt.Errorf("out of range for %s", fv.Kind())
		}
		fv.SetInt(n)
	default:
		return fmt.Errorf("unsupported field type %s", fv.Kind())
	}
	return nil
}

// 只有标记 env:"bytes" 的容量与 Compose tmpfs 共用写法，YAML 仍按整数字节解析。
func parseEnvInt(raw, format string) (int64, error) {
	if format != "bytes" {
		return strconv.ParseInt(raw, 10, 64)
	}
	if raw == "" || raw[0] < '1' || raw[0] > '9' {
		return 0, strconv.ErrSyntax
	}
	shift := 0
	switch raw[len(raw)-1] {
	case 'k':
		shift = 10
	case 'm':
		shift = 20
	case 'g':
		shift = 30
	}
	if shift != 0 {
		raw = raw[:len(raw)-1]
	}
	// 解析时就为单位换算和符号位留足空间，避免移位后溢出。
	n, err := strconv.ParseUint(raw, 10, 63-shift)
	if err != nil {
		return 0, err
	}
	return int64(n) << shift, nil
}

// camelToUpperSnake 把 yaml 里的 camelCase 键名变成环境变量片段。
//
//	workRoot       → WORK_ROOT
//	cpuNs          → CPU_NS
//	sandboxURL     → SANDBOX_URL   （连续大写不拆开）
//	maxBlobBytes   → MAX_BLOB_BYTES
func camelToUpperSnake(s string) string {
	var b strings.Builder
	runes := []rune(s)
	for i, r := range runes {
		if i > 0 && isUpper(r) {
			prev := runes[i-1]
			next := rune(0)
			if i+1 < len(runes) {
				next = runes[i+1]
			}
			// 前一个是小写/数字 → 这是一个新词的开头（cpuNs 的 N）
			// 前一个是大写、后一个是小写 → 缩写结束、新词开始（URLPath 的 P）
			if !isUpper(prev) || (next != 0 && !isUpper(next)) {
				b.WriteByte('_')
			}
		}
		b.WriteRune(r)
	}
	return strings.ToUpper(b.String())
}

func isUpper(r rune) bool { return r >= 'A' && r <= 'Z' }
