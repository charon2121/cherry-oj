package com.cherryoj.judgingservice.formal;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final ConcurrentMap<String, ActiveAttempt> active = new ConcurrentHashMap<>();
    private final Semaphore slots;

    private static final class ActiveAttempt {
        final FormalTaskStore.Task task;
        private volatile Future<?> future;
        private volatile boolean cancelled;

        ActiveAttempt(FormalTaskStore.Task task) {
            this.task = task;
        }

        void attach(Future<?> future) {
            this.future = future;
            if (cancelled) future.cancel(true);
        }

        void cancel() {
            cancelled = true;
            Future<?> running = future;
            if (running != null) running.cancel(true);
        }
    }

    FormalWorker(FormalTaskStore store, FormalAttemptRunner attempts, FormalProperties properties) {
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
                running.attach(executor.submit(() -> {
                    try {
                        attempts.execute(task);
                    } finally {
                        active.remove(task.id(), running);
                        slots.release();
                    }
                }));
            } catch (RejectedExecutionException stopping) {
                active.remove(task.id(), running);
                slots.release();
                return;
            }
        }
    }

    @PreDestroy
    public void stop() {
        executor.shutdownNow();
    }
}
