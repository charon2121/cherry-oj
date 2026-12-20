// 白盒注入传输层，避免为心跳用例起一个真实的控制面。
package registry

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"cherry-oj/judge-engine/internal/contract"
	"cherry-oj/judge-engine/judge/config"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func testRegistry(t *testing.T) *Registry {
	t.Helper()
	c := config.Default()
	c.Judge.Node.Enabled, c.Judge.Node.ControlToken = true, "control"
	// 会话号必须是合法 UUID：租约校验会拿它比对，随手写个字符串会让租约被判无效，
	// 于是节点一直重新注册而不是转入心跳。
	return New(c.Judge.Node, contract.NodeRegistration{NodeID: c.Judge.Node.ID,
		SessionID: "019c8e42-7f70-7000-8000-000000000001",
		Languages: []string{"cpp"}, Endpoint: c.Judge.Node.AdvertiseURL,
		Parallelism: c.Execution.Parallelism, QueueSize: c.Execution.QueueSize, ClockRatio: c.Judge.ClockRatio},
		slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestRunRetriesRegistersHeartbeatsAndStops(t *testing.T) {
	n := testRegistry(t)
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		n.client = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
			count := calls.Add(1)
			if r.Header.Get("Authorization") != "Bearer control" {
				t.Error("missing auth")
			}
			if count == 1 {
				return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader("private failure"))}, nil
			}
			if count > 2 && !strings.HasSuffix(r.URL.Path, "/heartbeat") {
				t.Error("expected heartbeat")
			}
			b, e := json.Marshal(contract.NodeLease{NodeID: n.registration.NodeID, LeaseDurationNs: 35_000_000_000})
			if e != nil {
				t.Fatal(e)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
		})}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { defer close(done); n.Run(ctx) }()
		time.Sleep(12 * time.Second)
		synctest.Wait()
		cancel()
		<-done
		if calls.Load() != 3 {
			t.Fatalf("calls=%d", calls.Load())
		}
	})
}

func TestOldSessionConflictStopsRegistration(t *testing.T) {
	n := testRegistry(t)
	var calls atomic.Int32
	n.client = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		return &http.Response{StatusCode: 409, Body: io.NopCloser(strings.NewReader("conflict"))}, nil
	})}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	n.Run(ctx)
	if calls.Load() != 1 || ctx.Err() != nil {
		t.Fatal("old session kept retrying")
	}
}

// 租约短于 1 s 视为无效，不能据此把心跳间隔压到毫秒级。
func TestLeaseShorterThanOneSecondIsRejected(t *testing.T) {
	for _, tc := range []struct {
		duration time.Duration
		ok       bool
	}{{999 * time.Millisecond, false}, {time.Second, true}} {
		n := testRegistry(t)
		n.client = &http.Client{Transport: transportFunc(func(*http.Request) (*http.Response, error) {
			b, err := json.Marshal(contract.NodeLease{NodeID: n.registration.NodeID,
				LeaseDurationNs: tc.duration.Nanoseconds()})
			if err != nil {
				t.Fatal(err)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
		})}
		if _, err := n.exchange(context.Background(), "register", n.registration); (err == nil) != tc.ok {
			t.Errorf("lease=%s err=%v", tc.duration, err)
		}
	}
}
