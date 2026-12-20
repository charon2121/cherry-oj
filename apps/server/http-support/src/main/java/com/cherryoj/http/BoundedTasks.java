package com.cherryoj.http;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import java.util.function.Supplier;

/** 实例独占并发额度。请求取消后，已启动的任务仍占用额度直至实际退出。 */
public final class BoundedTasks implements AutoCloseable {
    private final ExecutorService executor;
    private final Semaphore slots;

    public BoundedTasks(int concurrency) {
        this(concurrency, Executors.newVirtualThreadPerTaskExecutor());
    }

    BoundedTasks(int concurrency, ExecutorService executor) {
        if (concurrency < 1) throw new IllegalArgumentException("positive concurrency required");
        this.slots = new Semaphore(concurrency);
        this.executor = executor;
    }

    public <T> CompletableFuture<T> submit(
            long waitMs,
            Supplier<T> work,
            Supplier<? extends RuntimeException> busy,
            Supplier<? extends RuntimeException> timeout,
            Function<Throwable, ? extends RuntimeException> failure) {
        if (!slots.tryAcquire()) throw busy.get();
        var claimed = new AtomicBoolean();
        var result = new CompletableFuture<T>();
        Future<?> task;
        try {
            task = executor.submit(() -> {
                if (!claimed.compareAndSet(false, true)) return;
                try {
                    T value;
                    try {
                        value = work.get();
                    } finally {
                        // 完成通知可能同步触发下一次请求，先归还槽位。
                        slots.release();
                    }
                    result.complete(value);
                } catch (Throwable error) {
                    result.completeExceptionally(failure.apply(error));
                }
            });
        } catch (RejectedExecutionException stopped) {
            slots.release();
            throw failure.apply(stopped);
        }

        // 正常完成时注销定时器，避免在整个超时窗口内保留源码和输入。
        var timer = new CompletableFuture<Void>();
        timer.orTimeout(waitMs, TimeUnit.MILLISECONDS).exceptionallyAsync(expired -> {
            if (result.completeExceptionally(timeout.get())) cancel(task, claimed);
            return null;
        });
        result.whenComplete((value, error) -> {
            timer.complete(null);
            if (result.isCancelled()) cancel(task, claimed);
        });
        return result;
    }

    private void cancel(Future<?> task, AtomicBoolean claimed) {
        task.cancel(true);
        if (claimed.compareAndSet(false, true)) slots.release();
    }

    @Override
    public void close() {
        executor.shutdownNow();
    }
}
