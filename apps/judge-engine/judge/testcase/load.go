package testcase

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

const (
	defaultMaxFileBytes  = 256 << 20
	defaultMaxTotalBytes = 1 << 30
	defaultFetchTimeout  = 5 * time.Minute
)

// Options 的零值除 WorkRoot 外都是安全的默认：没配置不等于不限制，也不等于限制为 0。
type Options struct {
	// WorkRoot 是本地副本的父目录；未配置 Cache 时每次 Load 在下面建临时子目录，Set.Close 时删除。
	WorkRoot string
	// Cache 非空时按 digest 复用只读副本，避免重复下载和复制。本地发布文件仍按清单校验。
	Cache *Cache
	// MaxFileBytes 与 MaxTotalBytes 限制元数据声明的单个文件与全部文件的大小；超限整体拒绝。
	MaxFileBytes  int64
	MaxTotalBytes int64
	// FetchTimeout 是读取单个文件（HTTP 请求）的期限；本地文件不受它约束。
	FetchTimeout time.Duration
}

func (o Options) withDefaults() Options {
	if o.MaxFileBytes <= 0 {
		o.MaxFileBytes = defaultMaxFileBytes
	}
	if o.MaxTotalBytes <= 0 {
		o.MaxTotalBytes = defaultMaxTotalBytes
	}
	if o.FetchTimeout <= 0 {
		o.FetchTimeout = defaultFetchTimeout
	}
	return o
}

// Set 是一次 Load 得到的测试数据：本地副本里的测试点，加上这份数据的指纹。
type Set struct {
	Testcases []TestCase
	// Digest 是 testdata.json 的 digest，判题结果带着它，用来追溯这次拿哪份数据判的。
	Digest  string
	dir     string
	release func() error
}

// Close 释放本地副本：非缓存模式删除临时目录，缓存模式归还引用计数。
func (s Set) Close() error {
	if s.release != nil {
		return s.release()
	}
	if s.dir == "" {
		return nil
	}
	return os.RemoveAll(s.dir)
}

// Prepared 是已校验元数据（testdata.json）但尚未复制测试点文件的测试集描述，
// 用于让编译型语言先拿到 Digest，待编译通过后再加载实际测试点文件。
type Prepared struct {
	Digest        string
	TestcaseCount int
	location      string
	src           source
	meta          metadata
	opts          Options
}

// Inspect 仅读取并校验 testdata.json 与大小上限，不复制任何 .in/.out 测试点文件。
func Inspect(ctx context.Context, opts Options, location string) (Prepared, error) {
	opts = opts.withDefaults()
	if opts.WorkRoot == "" {
		return Prepared{}, errors.New("test data work root is not configured")
	}
	src, err := newSource(location, opts.FetchTimeout)
	if err != nil {
		return Prepared{}, err
	}
	meta, err := readMetadata(ctx, src)
	if err != nil {
		return Prepared{}, fmt.Errorf("load test data from %s: %w", location, err)
	}
	if err := checkLimits(meta, opts); err != nil {
		return Prepared{}, fmt.Errorf("load test data from %s: %w", location, err)
	}
	return Prepared{
		Digest:        meta.Digest,
		TestcaseCount: len(meta.Testcases),
		location:      location,
		src:           src,
		meta:          meta,
		opts:          opts,
	}, nil
}

// Load 完成测试点文件的缓存命中或本地复制，并在撞上写入方替换数据时自动重读元数据重试一次。
func (p Prepared) Load(ctx context.Context) (Set, error) {
	meta := p.meta
	for attempt := 1; ; attempt++ {
		if attempt > 1 {
			var err error
			meta, err = readMetadata(ctx, p.src)
			if err != nil {
				return Set{}, fmt.Errorf("load test data from %s: %w", p.location, err)
			}
			if err := checkLimits(meta, p.opts); err != nil {
				return Set{}, fmt.Errorf("load test data from %s: %w", p.location, err)
			}
		}
		set, err := materialize(ctx, p.src, meta, p.opts)
		if err == nil {
			return set, nil
		}
		if attempt == 2 || ctx.Err() != nil || !retryable(err) {
			return Set{}, fmt.Errorf("load test data from %s: %w", p.location, err)
		}
	}
}

// errChanged 表示文件与 testdata.json 对不上，多半是读取撞上了写入方替换数据。
var errChanged = errors.New("test data does not match testdata.json")

// Load 按协议读取 location 下的测试数据并复制到本地（配置了 Cache 时按 digest 复用）。
//
// 测试点顺序以 testdata.json 的 testcases 为准。文件缺失、大小或 SHA-256 对不上时，重读一次
// testdata.json 并重试一次，容忍读取撞上写入方的替换；testdata.json 本身读不到或不合规不重试。
func Load(ctx context.Context, opts Options, location string) (Set, error) {
	prepared, err := Inspect(ctx, opts, location)
	if err != nil {
		return Set{}, err
	}
	return prepared.Load(ctx)
}

// retryable 判断复制数据时的错误是不是「读取撞上写入方替换数据」：文件对不上、不见了，或者读本地文件时
// 操作系统报错（macOS 上读取撞上符号链接被替换的瞬间会得到 EINVAL）。大小上限、HTTP 状态码这类错误
// 重试也不会好，不在其内。
func retryable(err error) bool {
	var pathError *fs.PathError
	return errors.Is(err, errChanged) || errors.Is(err, fs.ErrNotExist) || errors.As(err, &pathError)
}

func readMetadata(ctx context.Context, src source) (metadata, error) {
	rc, err := src.open(ctx, MetadataFile)
	if err != nil {
		return metadata{}, fmt.Errorf("open %s: %w", MetadataFile, err)
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, maxMetadataBytes+1))
	if err != nil {
		return metadata{}, fmt.Errorf("read %s: %w", MetadataFile, err)
	}
	if len(data) > maxMetadataBytes {
		return metadata{}, fmt.Errorf("%s is larger than %d bytes", MetadataFile, maxMetadataBytes)
	}
	return parseMetadata(data)
}

func checkLimits(meta metadata, opts Options) error {
	if meta.TotalBytes > opts.MaxTotalBytes {
		return fmt.Errorf("test data is %d bytes, over the %d byte limit", meta.TotalBytes, opts.MaxTotalBytes)
	}
	for _, c := range meta.Testcases {
		for _, f := range []fileMetadata{c.Input, c.Output} {
			if f.SizeBytes > opts.MaxFileBytes {
				return fmt.Errorf("case %q has a %d byte file, over the %d byte limit", c.Name, f.SizeBytes, opts.MaxFileBytes)
			}
		}
	}
	return nil
}

func materialize(ctx context.Context, src source, meta metadata, opts Options) (Set, error) {
	if opts.Cache != nil {
		return opts.Cache.acquire(ctx, src, meta, opts.WorkRoot)
	}
	if err := os.MkdirAll(opts.WorkRoot, 0o700); err != nil {
		return Set{}, fmt.Errorf("create work root: %w", err)
	}
	dir, err := os.MkdirTemp(opts.WorkRoot, "run-")
	if err != nil {
		return Set{}, fmt.Errorf("create work directory: %w", err)
	}
	cases, err := copyFiles(ctx, src, dir, meta)
	if err != nil {
		os.RemoveAll(dir)
		return Set{}, err
	}
	return Set{Testcases: cases, Digest: meta.Digest, dir: dir}, nil
}

func copyFiles(ctx context.Context, src source, dir string, meta metadata) ([]TestCase, error) {
	cases := make([]TestCase, 0, len(meta.Testcases))
	for _, c := range meta.Testcases {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		in, err := copyFile(ctx, src, dir, c.inputFile(), c.Input)
		if err != nil {
			return nil, err
		}
		out, err := copyFile(ctx, src, dir, c.outputFile(), c.Output)
		if err != nil {
			return nil, err
		}
		cases = append(cases, TestCase{Name: c.Name, Input: in, Expected: &out})
	}
	return cases, nil
}

// copyFile 把一个文件流式复制到 dir，同时算 SHA-256，复制完成后核对大小与 SHA-256。
func copyFile(ctx context.Context, src source, dir, name string, want fileMetadata) (Blob, error) {
	rc, err := src.open(ctx, name)
	if err != nil {
		return Blob{}, fmt.Errorf("open %s: %w", name, err)
	}
	defer rc.Close()

	path := filepath.Join(dir, name)
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return Blob{}, fmt.Errorf("create %s: %w", path, err)
	}
	if err := errors.Join(copyVerified(f, rc, name, want), f.Close()); err != nil {
		return Blob{}, fmt.Errorf("copy %s: %w", name, err)
	}
	return Blob{Size: want.SizeBytes, Open: func() (io.ReadCloser, error) { return os.Open(path) }}, nil
}

func (s localSource) verify(ctx context.Context, name string, want fileMetadata) error {
	rc, err := s.open(ctx, name)
	if err != nil {
		return fmt.Errorf("open %s: %w", name, err)
	}
	defer rc.Close()
	return copyVerified(io.Discard, rc, name, want)
}

// 冷加载和缓存命中都按声明的上限流式校验，多读一个字节以发现追加的内容。
func copyVerified(dst io.Writer, src io.Reader, name string, want fileMetadata) error {
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, hash), io.LimitReader(src, want.SizeBytes+1))
	if err != nil {
		return fmt.Errorf("read or write %s: %w", name, err)
	}
	if n != want.SizeBytes {
		return fmt.Errorf("%w: %s does not have the %d bytes declared", errChanged, name, want.SizeBytes)
	}
	if got := hex.EncodeToString(hash.Sum(nil)); got != want.SHA256 {
		return fmt.Errorf("%w: %s has sha256 %s, declared %s", errChanged, name, got, want.SHA256)
	}
	return nil
}

// PrepareWorkRoot 建好本地副本的父目录，并清掉上一个进程遗留的内容。
// 每个 judge 进程独占自己的 WorkRoot，所以启动时清空是安全的；两个进程不能共用同一个目录。
func PrepareWorkRoot(root string) error {
	if err := os.MkdirAll(root, 0o700); err != nil {
		return fmt.Errorf("create test data work root %s: %w", root, err)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return fmt.Errorf("read test data work root %s: %w", root, err)
	}
	var errs []error
	for _, e := range entries {
		if err := os.RemoveAll(filepath.Join(root, e.Name())); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
