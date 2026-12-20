package com.cherryoj.judgingservice.formal;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "cherry.formal.enabled", havingValue = "true")
public class FormalWorker {
    private static final Logger log = LoggerFactory.getLogger(FormalWorker.class);
    private final FormalTaskStore store;
    private final FormalAttemptRunner attempts;
    private final FormalProperties properties;
    private final ExecutorService executor;
    private final ConcurrentMap<String, ActiveAttempt> active = new ConcurrentHashMap<>();
    private final Semaphore slots;

    private final class ActiveAttempt {
        final FormalTaskStore.Task task;
        final FutureTask<Void> future = new FutureTask<>(this::execute, null);
        // 只有先进入执行或先取消排队的一方负责归还槽位。Future 已取消不代表执行线程已退出。
        private final AtomicBoolean slotOwner = new AtomicBoolean();

        ActiveAttempt(FormalTaskStore.Task task) {
            this.task = task;
        }

        private void execute() {
            if (!slotOwner.compareAndSet(false, true)) return;
            try {
                attempts.execute(task);
            } finally {
                release();
            }
        }

        void cancel() {
            boolean queued = slotOwner.compareAndSet(false, true);
            future.cancel(true);
            if (queued) release();
        }

        private void release() {
            active.remove(task.id(), this);
            slots.release();
        }
    }

    @Autowired
    FormalWorker(FormalTaskStore store, FormalAttemptRunner attempts, FormalProperties properties) {
        this(store, attempts, properties, Executors.newVirtualThreadPerTaskExecutor());
    }

    FormalWorker(
            FormalTaskStore store,
            FormalAttemptRunner attempts,
            FormalProperties properties,
            ExecutorService executor) {
        this.executor = executor;
        this.store = store;
        this.attempts = attempts;
        this.properties = properties;
        slots = new Semaphore(properties.parallelism());
    }

    @Scheduled(fixedDelay = 500, scheduler = "formalTaskScheduler")
    public void poll() {
        for (var entry : active.entrySet()) {
            ActiveAttempt running = entry.getValue();
            boolean renewed;
            try {
                renewed = store.renew(running.task, properties.leaseDuration());
            } catch (RuntimeException error) {
                log.warn(
                        "formal.lease.renew.failed taskId={} submissionId={} attemptNo={} error={}",
                        running.task.id(),
                        running.task.submissionId(),
                        running.task.attemptNo(),
                        error.getMessage());
                continue;
            }
            if (!renewed) {
                log.warn(
                        "formal.lease.lost taskId={} submissionId={} attemptNo={}",
                        running.task.id(),
                        running.task.submissionId(),
                        running.task.attemptNo());
                active.remove(entry.getKey(), running);
                running.cancel();
            }
        }
        store.expireDue();
        while (slots.tryAcquire()) {
            FormalTaskStore.Task task;
            try {
                task = store.claim(properties.leaseDuration());
            } catch (RuntimeException error) {
                slots.release();
                throw error;
            }
            if (task == null) {
                slots.release();
                return;
            }
            var running = new ActiveAttempt(task);
            active.put(task.id(), running);
            try {
                executor.execute(running.future);
            } catch (RejectedExecutionException stopping) {
                running.cancel();
                return;
            }
        }
    }

    @PreDestroy
    public void stop() {
        executor.shutdownNow();
        active.values().forEach(ActiveAttempt::cancel);
    }
}
