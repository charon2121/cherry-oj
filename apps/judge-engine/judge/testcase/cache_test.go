package testcase_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cherry-oj/judge-engine/judge/testcase"
)

func readBlobString(t *testing.T, b testcase.Blob) string {
	t.Helper()
	rc, err := b.Open()
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer rc.Close()
	data, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	return string(data)
}

func TestCacheHitChecksCurrentLocalFilesWithoutDisturbingActiveSets(t *testing.T) {
	for _, tt := range []struct {
		name, file, content string
	}{
		{"same size input", "1.in", "2 1\n"},
		{"same size answer", "2.out", "94\n"},
		{"missing answer", "1.out", ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := newTestData(t, golden)
			opts := options(t)
			opts.Cache = testcase.NewCache(testcase.CacheOptions{MaxEntries: 1})
			active, err := testcase.Load(t.Context(), opts, dir)
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, tt.file)
			if tt.content == "" {
				err = os.Remove(path)
			} else {
				err = os.WriteFile(path, []byte(tt.content), 0o644)
			}
			if err != nil {
				t.Fatal(err)
			}
			if set, err := testcase.Load(t.Context(), opts, dir); err == nil {
				set.Close()
				t.Fatal("cache hid a changed file")
			} else if !strings.Contains(err.Error(), tt.file) {
				t.Fatalf("missing file name in error: %v", err)
			}
			for i, tc := range active.Testcases {
				if read(t, tc.Input) != golden[i].in || read(t, *tc.Expected) != golden[i].out {
					t.Fatal("an active snapshot changed")
				}
			}
			if err := active.Close(); err != nil {
				t.Fatal(err)
			}
			other, err := testcase.Load(t.Context(), opts, newTestData(t, golden[:1]))
			if err != nil {
				t.Fatal(err)
			}
			defer other.Close()
			if left := entries(t, opts.WorkRoot); len(left) != 1 {
				t.Fatalf("failed cache hit leaked a reference: %v", left)
			}
		})
	}
}

func TestCacheHitRetriesInconsistentSizesEvenWhenDigestMatches(t *testing.T) {
	opts := options(t)
	opts.Cache = testcase.NewCache(testcase.CacheOptions{})
	first, err := testcase.Load(t.Context(), opts, newTestData(t, golden))
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()

	// 只改变声明的长度，保证指纹和声明总量仍然自洽。
	meta := metadataFor(golden)
	tc := meta["testcases"].([]any)[0].(map[string]any)
	tc["input"].(map[string]any)["sizeBytes"] = len(golden[0].in) + 1
	meta["totalBytes"] = meta["totalBytes"].(int64) + 1
	table := map[string]string{"/data/testdata.json": string(marshal(t, meta))}
	srv := serve(t, func(w http.ResponseWriter, path string, _ int) { respond(w, table, path) })
	if set, err := testcase.Load(t.Context(), opts, srv.URL+"/data"); err == nil {
		set.Close()
		t.Fatal("cache accepted inconsistent file sizes")
	} else if !strings.Contains(err.Error(), "file sizes") {
		t.Fatalf("unexpected error: %v", err)
	}
	if got := srv.hitCount("/data/testdata.json"); got != 2 {
		t.Fatalf("metadata reads = %d, want 2 including one retry", got)
	}
}

func TestCacheHitAvoidsRefetchingFiles(t *testing.T) {
	dir := newTestData(t, golden)
	var dataFetches atomic.Int32
	fs := http.FileServer(http.Dir(dir))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, ".in") || strings.HasSuffix(r.URL.Path, ".out") {
			dataFetches.Add(1)
		}
		fs.ServeHTTP(w, r)
	}))
	defer srv.Close()

	opts := options(t)
	opts.Cache = testcase.NewCache(testcase.CacheOptions{})

	first, err := testcase.Load(context.Background(), opts, srv.URL)
	if err != nil {
		t.Fatalf("first Load: %v", err)
	}
	if got := readBlobString(t, first.Testcases[0].Input); got != golden[0].in {
		t.Fatalf("first input = %q, want %q", got, golden[0].in)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("first Close: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("second Close on same Set should be idempotent: %v", err)
	}

	wantFetches := int32(len(golden) * 2)
	if got := dataFetches.Load(); got != wantFetches {
		t.Fatalf("after first Load: dataFetches = %d, want %d", got, wantFetches)
	}

	second, err := testcase.Load(context.Background(), opts, srv.URL)
	if err != nil {
		t.Fatalf("second Load: %v", err)
	}
	defer second.Close()
	if got := readBlobString(t, *second.Testcases[1].Expected); got != golden[1].out {
		t.Fatalf("second expected = %q, want %q", got, golden[1].out)
	}
	if got := dataFetches.Load(); got != wantFetches {
		t.Fatalf("cache hit should not re-fetch .in/.out: dataFetches = %d, want %d", got, wantFetches)
	}
}

func TestCacheSingleflightCoalescesConcurrentLoads(t *testing.T) {
	dir := newTestData(t, golden)
	var dataFetches atomic.Int32
	fs := http.FileServer(http.Dir(dir))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, ".in") || strings.HasSuffix(r.URL.Path, ".out") {
			dataFetches.Add(1)
			time.Sleep(20 * time.Millisecond)
		}
		fs.ServeHTTP(w, r)
	}))
	defer srv.Close()

	opts := options(t)
	opts.Cache = testcase.NewCache(testcase.CacheOptions{})

	const workers = 8
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			set, err := testcase.Load(context.Background(), opts, srv.URL)
			if err != nil {
				errs <- err
				return
			}
			defer set.Close()
			rc, err := set.Testcases[0].Input.Open()
			if err != nil {
				errs <- err
				return
			}
			_, err = io.ReadAll(rc)
			rc.Close()
			if err != nil {
				errs <- err
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent Load failed: %v", err)
	}
	if got, want := dataFetches.Load(), int32(len(golden)*2); got != want {
		t.Fatalf("singleflight should coalesce fetches: got %d, want %d", got, want)
	}
}

func TestCacheLRUEvictionRespectsActiveRefs(t *testing.T) {
	dirA := newTestData(t, []pair{{"1", "in-a\n", "out-a\n"}})
	dirB := newTestData(t, []pair{{"1", "in-b\n", "out-b\n"}})
	dirC := newTestData(t, []pair{{"1", "in-c\n", "out-c\n"}})

	opts := options(t)
	opts.Cache = testcase.NewCache(testcase.CacheOptions{MaxEntries: 1})

	setA, err := testcase.Load(context.Background(), opts, dirA)
	if err != nil {
		t.Fatalf("Load A: %v", err)
	}

	// A 仍被持有（refs=1），加载 B 不能淘汰 A。
	setB, err := testcase.Load(context.Background(), opts, dirB)
	if err != nil {
		t.Fatalf("Load B: %v", err)
	}
	if got := readBlobString(t, setA.Testcases[0].Input); got != "in-a\n" {
		t.Fatalf("active A was corrupted/evicted: got %q", got)
	}
	if got := len(entries(t, opts.WorkRoot)); got != 2 {
		t.Fatalf("both active A and B should exist: got %d entries", got)
	}

	// 归还 A 与 B 后再加载 C，A 和 B 都应被淘汰，只保留 C。
	if err := setA.Close(); err != nil {
		t.Fatalf("Close A: %v", err)
	}
	if err := setB.Close(); err != nil {
		t.Fatalf("Close B: %v", err)
	}
	setC, err := testcase.Load(context.Background(), opts, dirC)
	if err != nil {
		t.Fatalf("Load C: %v", err)
	}
	defer setC.Close()

	left := entries(t, opts.WorkRoot)
	if len(left) != 1 || left[0] != "cache-"+setC.Digest {
		t.Fatalf("after eviction workRoot = %v, want [cache-%s]", left, setC.Digest)
	}
}

func TestLocalSourceRejectsSymlinkFile(t *testing.T) {
	dir := newTestData(t, golden)
	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte(golden[0].in), 0o600); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(dir, "1.in")
	if err := os.Remove(target); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, target); err != nil {
		t.Fatal(err)
	}

	if _, err := testcase.Load(context.Background(), options(t), dir); err == nil {
		t.Fatal("Load should reject symlinked testcase file")
	}
}

func TestHTTPSourceRejectsRedirect(t *testing.T) {
	dir := newTestData(t, golden)
	realSrv := httptest.NewServer(http.FileServer(http.Dir(dir)))
	defer realSrv.Close()

	var redirectedHits atomic.Int32
	redirectSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirectedHits.Add(1)
		http.Redirect(w, r, realSrv.URL+r.URL.Path, http.StatusFound)
	}))
	defer redirectSrv.Close()

	if _, err := testcase.Load(context.Background(), options(t), redirectSrv.URL); err == nil {
		t.Fatal("Load should reject HTTP 302 redirect")
	}
	if got := redirectedHits.Load(); got != 1 {
		t.Fatalf("redirect server hits = %d, want 1", got)
	}
}
