package com.cherryoj.judging.trial;

import static org.junit.jupiter.api.Assertions.*;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

class BoundedTasksTests {
    private static CompletableFuture<String> submit(BoundedTasks tasks, long waitMs, Supplier<String> work) {
        return tasks.submit(
                waitMs,
                work,
                () -> new IllegalStateException("busy"),
                () -> new IllegalStateException("timeout"),
                IllegalStateException::new);
    }

    @Test
    void cancellationBeforeStartReturnsOnlyOnePermit() throws Exception {
        var executor = Executors.newSingleThreadExecutor();
        var release = new CountDownLatch(1);
        executor.submit(() -> release.await(5, TimeUnit.SECONDS));
        try (var tasks = new BoundedTasks(1, executor)) {
            var queued = submit(tasks, 5000, () -> fail("cancelled task ran"));
            assertTrue(queued.cancel(true));
            var next = submit(tasks, 5000, () -> "next");
            assertThrows(IllegalStateException.class, () -> submit(tasks, 5000, () -> "extra"));
            release.countDown();
            assertEquals("next", next.get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void timedOutWorkKeepsPermitUntilCleanupFinishes() throws Exception {
        var interrupted = new CountDownLatch(1);
        var cleanup = new CompletableFuture<String>();
        var executor = Executors.newSingleThreadExecutor();
        try (var tasks = new BoundedTasks(1, executor)) {
            try {
                var running = submit(tasks, 500, () -> {
                    try {
                        Thread.sleep(5000);
                    } catch (InterruptedException expected) {
                        interrupted.countDown();
                    }
                    return cleanup.join();
                });
                assertEquals(
                        "timeout",
                        assertThrows(ExecutionException.class, () -> running.get(5, TimeUnit.SECONDS))
                                .getCause()
                                .getMessage());
                assertTrue(interrupted.await(5, TimeUnit.SECONDS));
                assertThrows(IllegalStateException.class, () -> submit(tasks, 5000, () -> "extra"));
            } finally {
                cleanup.complete("clean");
            }
            executor.submit(() -> {}).get(5, TimeUnit.SECONDS);
            assertEquals("next", submit(tasks, 5000, () -> "next").get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void failedTaskReturnsPermitBeforeNotifyingDependents() throws Exception {
        try (var tasks = new BoundedTasks(1)) {
            var start = new CompletableFuture<Void>();
            var first = submit(tasks, 5000, () -> {
                start.join();
                throw new IllegalArgumentException();
            });
            var second = first.handle((value, error) -> submit(tasks, 5000, () -> "next"));
            start.complete(null);
            assertEquals("next", second.thenCompose(next -> next).get(5, TimeUnit.SECONDS));
            assertInstanceOf(
                    IllegalArgumentException.class,
                    assertThrows(ExecutionException.class, first::get)
                            .getCause()
                            .getCause());
        }
    }

    @Test
    void rejectedTaskCannotLeakAPermit() {
        var tasks = new BoundedTasks(1);
        tasks.close();
        for (int i = 0; i < 2; i++) {
            var error = assertThrows(IllegalStateException.class, () -> submit(tasks, 5000, () -> "never"));
            assertInstanceOf(RejectedExecutionException.class, error.getCause());
        }
    }
}
