package testcase

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sync"
)

const (
	defaultCacheMaxEntries    = 64
	defaultCacheMaxTotalBytes = 2 << 30
)

// CacheOptions 配置本地按 digest 复用的测试数据缓存。零值是安全的默认上限。
type CacheOptions struct {
	MaxEntries    int
	MaxTotalBytes int64
}

func (o CacheOptions) withDefaults() CacheOptions {
	if o.MaxEntries <= 0 {
		o.MaxEntries = defaultCacheMaxEntries
	}
	if o.MaxTotalBytes <= 0 {
		o.MaxTotalBytes = defaultCacheMaxTotalBytes
	}
	return o
}

// Cache 按 testdata.json 的 digest 缓存已通过 SHA-256 校验的本地只读副本。
// 正在被判题使用的条目受引用计数保护不会被淘汰；同一 digest 的并发拉取由 inflight 合并为一次。
type Cache struct {
	maxEntries    int
	maxTotalBytes int64

	mu         sync.Mutex
	entries    map[string]*cacheEntry
	inflight   map[string]*inflightLoad
	totalBytes int64
	clock      uint64
}

type cacheEntry struct {
	digest    string
	dir       string
	sizeBytes int64
	meta      metadata
	refs      int
	lastUsed  uint64
}

type inflightLoad struct {
	done chan struct{}
	err  error
}

func NewCache(opts CacheOptions) *Cache {
	opts = opts.withDefaults()
	return &Cache{
		maxEntries:    opts.MaxEntries,
		maxTotalBytes: opts.MaxTotalBytes,
		entries:       make(map[string]*cacheEntry),
		inflight:      make(map[string]*inflightLoad),
	}
}

func (c *Cache) acquire(ctx context.Context, src source, meta metadata, workRoot string) (Set, error) {
	for {
		c.mu.Lock()
		if e, ok := c.entries[meta.Digest]; ok {
			e.refs++
			c.clock++
			e.lastUsed = c.clock
			c.mu.Unlock()

			// 先持有引用再解锁，校验期间不阻塞其他题目，也不影响正在判题的副本。
			set := c.buildSet(e)
			if err := e.validateHit(ctx, src, meta); err != nil {
				return Set{}, errors.Join(err, set.Close())
			}
			return set, nil
		}
		if in, ok := c.inflight[meta.Digest]; ok {
			c.mu.Unlock()
			select {
			case <-in.done:
				if in.err != nil {
					return Set{}, in.err
				}
				continue
			case <-ctx.Done():
				return Set{}, ctx.Err()
			}
		}
		in := &inflightLoad{done: make(chan struct{})}
		c.inflight[meta.Digest] = in
		c.mu.Unlock()

		e, err := c.populate(ctx, src, meta, workRoot)

		c.mu.Lock()
		delete(c.inflight, meta.Digest)
		in.err = err
		var evicted []string
		if err == nil {
			c.clock++
			e.refs = 1
			e.lastUsed = c.clock
			c.entries[meta.Digest] = e
			c.totalBytes += e.sizeBytes
			evicted = c.evictLocked()
		}
		close(in.done)
		c.mu.Unlock()

		removeDirs(evicted)
		if err != nil {
			return Set{}, err
		}
		return c.buildSet(e), nil
	}
}

func (e *cacheEntry) validateHit(ctx context.Context, src source, meta metadata) error {
	// digest 只覆盖文件名、顺序和 SHA-256，不含声明的字节数。
	if !slices.Equal(e.meta.Testcases, meta.Testcases) {
		return fmt.Errorf("%w: file sizes differ from the verified copy", errChanged)
	}
	local, ok := src.(localSource)
	if !ok {
		// HTTP 发布地址按协议不可变，命中后继续复用已验证的下载。
		return nil
	}
	// 本地发布目录的文件可能被单独修改，清单相同不能证明文件仍然匹配。
	for _, tc := range meta.Testcases {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := local.verify(ctx, tc.inputFile(), tc.Input); err != nil {
			return err
		}
		if err := local.verify(ctx, tc.outputFile(), tc.Output); err != nil {
			return err
		}
	}
	return nil
}

func (c *Cache) populate(ctx context.Context, src source, meta metadata, workRoot string) (*cacheEntry, error) {
	if err := os.MkdirAll(workRoot, 0o700); err != nil {
		return nil, fmt.Errorf("create work root: %w", err)
	}
	tmpDir, err := os.MkdirTemp(workRoot, "cache-tmp-")
	if err != nil {
		return nil, fmt.Errorf("create cache staging directory: %w", err)
	}
	committed := false
	defer func() {
		if !committed {
			os.RemoveAll(tmpDir)
		}
	}()
	if _, err := copyFiles(ctx, src, tmpDir, meta); err != nil {
		return nil, err
	}
	finalDir := filepath.Join(workRoot, "cache-"+meta.Digest)
	if err := os.RemoveAll(finalDir); err != nil {
		return nil, fmt.Errorf("clear stale cache directory: %w", err)
	}
	if err := os.Rename(tmpDir, finalDir); err != nil {
		return nil, fmt.Errorf("commit cache directory: %w", err)
	}
	committed = true
	return &cacheEntry{
		digest:    meta.Digest,
		dir:       finalDir,
		sizeBytes: meta.TotalBytes,
		meta:      meta,
	}, nil
}

func (c *Cache) buildSet(e *cacheEntry) Set {
	cases := make([]TestCase, 0, len(e.meta.Testcases))
	for _, tc := range e.meta.Testcases {
		inPath := filepath.Join(e.dir, tc.inputFile())
		outPath := filepath.Join(e.dir, tc.outputFile())
		in := Blob{Size: tc.Input.SizeBytes, Open: func() (io.ReadCloser, error) { return os.Open(inPath) }}
		out := Blob{Size: tc.Output.SizeBytes, Open: func() (io.ReadCloser, error) { return os.Open(outPath) }}
		cases = append(cases, TestCase{Name: tc.Name, Input: in, Expected: &out})
	}
	var once sync.Once
	return Set{
		Testcases: cases,
		Digest:    e.digest,
		release: func() error {
			var evicted []string
			once.Do(func() {
				c.mu.Lock()
				e.refs--
				evicted = c.evictLocked()
				c.mu.Unlock()
			})
			return removeDirs(evicted)
		},
	}
}

func (c *Cache) evictLocked() []string {
	var dirs []string
	for len(c.entries) > c.maxEntries || c.totalBytes > c.maxTotalBytes {
		var victim *cacheEntry
		for _, e := range c.entries {
			if e.refs > 0 {
				continue
			}
			if victim == nil || e.lastUsed < victim.lastUsed {
				victim = e
			}
		}
		if victim == nil {
			break
		}
		delete(c.entries, victim.digest)
		c.totalBytes -= victim.sizeBytes
		dirs = append(dirs, victim.dir)
	}
	return dirs
}

func removeDirs(dirs []string) error {
	var errs []error
	for _, dir := range dirs {
		if err := os.RemoveAll(dir); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
