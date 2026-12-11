package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

class FormalWorkerTests {
    @Test
    void leaseLossCancelsInFlightAttemptAndReleasesSlot() throws Exception {
        var store = mock(FormalTaskStore.class);
        var runner = mock(FormalAttemptRunner.class);
        var properties = new FormalProperties(
                true,
                "requests",
                "lifecycle",
                "http://localhost",
                1,
                3,
                Duration.ofSeconds(30),
                Duration.ofMinutes(10),
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(1));
        var task1 = new FormalTaskStore.Task(
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString(),
                1,
                UUID.randomUUID().toString(),
                LocalDateTime.now(),
                "a".repeat(32),
                null);
        var task2 = new FormalTaskStore.Task(
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString(),
                1,
                UUID.randomUUID().toString(),
                LocalDateTime.now(),
                "b".repeat(32),
                null);

        var started = new CountDownLatch(1);
        var interrupted = new CountDownLatch(1);
        var secondStarted = new CountDownLatch(1);
        var wasInterrupted = new AtomicBoolean(false);

        when(store.claim(any())).thenReturn(task1, task2, null);
        when(store.renew(eq(task1), any())).thenReturn(false);
        doAnswer(invocation -> {
                    FormalTaskStore.Task current = invocation.getArgument(0);
                    if (current.id().equals(task1.id())) {
                        started.countDown();
                        try {
                            Thread.sleep(Duration.ofSeconds(30));
                        } catch (InterruptedException e) {
                            wasInterrupted.set(true);
                            interrupted.countDown();
                            Thread.currentThread().interrupt();
                        }
                    } else {
                        secondStarted.countDown();
                    }
                    return null;
                })
                .when(runner)
                .execute(any());

        var worker = new FormalWorker(store, runner, properties);
        try {
            worker.poll();
            assertTrue(started.await(5, TimeUnit.SECONDS), "first task should start");

            // 租约续期返回 false 后应立即中断在途执行线程。
            worker.poll();
            assertTrue(interrupted.await(5, TimeUnit.SECONDS), "in-flight task should be interrupted on lease loss");
            assertTrue(wasInterrupted.get());

            // 槽位释放后，下一次 poll 可以继续认领新任务。
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (!secondStarted.await(50, TimeUnit.MILLISECONDS) && System.nanoTime() < deadline) {
                worker.poll();
            }
            assertEquals(0, secondStarted.getCount(), "slot should be reusable after cancellation");
        } finally {
            worker.stop();
        }
    }

    @Test
    void transientRenewExceptionDoesNotCancelInFlightAttempt() throws Exception {
        var store = mock(FormalTaskStore.class);
        var runner = mock(FormalAttemptRunner.class);
        var properties = new FormalProperties(
                true,
                "requests",
                "lifecycle",
                "http://localhost",
                1,
                3,
                Duration.ofSeconds(30),
                Duration.ofMinutes(10),
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(1));
        var task = new FormalTaskStore.Task(
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString(),
                1,
                UUID.randomUUID().toString(),
                LocalDateTime.now(),
                "a".repeat(32),
                null);

        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var interrupted = new AtomicBoolean(false);

        when(store.claim(any())).thenReturn(task, (FormalTaskStore.Task) null);
        when(store.renew(eq(task), any())).thenThrow(new RuntimeException("transient db blip"));
        doAnswer(invocation -> {
                    started.countDown();
                    try {
                        release.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        interrupted.set(true);
                        Thread.currentThread().interrupt();
                    }
                    return null;
                })
                .when(runner)
                .execute(any());

        var worker = new FormalWorker(store, runner, properties);
        try {
            worker.poll();
            assertTrue(started.await(5, TimeUnit.SECONDS));
            assertDoesNotThrow(worker::poll);
            assertFalse(interrupted.get(), "transient renew error should not cancel running task");
            release.countDown();
        } finally {
            worker.stop();
        }
    }
}
