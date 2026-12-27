package com.cherryoj.server.files;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.transaction.support.TransactionTemplate;

/** 启动时恢复未完成的回收，之后只在对象到期时唤醒。 */
public final class FileExpiry implements ApplicationRunner, AutoCloseable {
    private final FileMapper db;
    private final FileStore store;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("file-expiry").daemon().factory());

    FileExpiry(FileMapper db, FileStore store, TransactionTemplate transactions, Clock clock) {
        this.db = db;
        this.store = store;
        this.transactions = transactions;
        this.clock = clock;
    }

    @Override
    public void run(ApplicationArguments args) {
        for (var file : db.expiring()) schedule(file.id(), file.expiresAt());
    }

    void schedule(String id, Instant deadline) {
        long delay = Duration.between(clock.instant(), deadline).toNanos();
        timer.schedule(() -> reclaim(id), delay, TimeUnit.NANOSECONDS);
    }

    void reclaim(String id) {
        try {
            transactions.executeWithoutResult(ignored -> {
                // 锁内复核引用。若业务已绑定、事务回滚或另一实例已处理，绝不能删文件。
                var deadline = db.lockExpiry(id);
                if (deadline == null) return;
                var now = clock.instant();
                if (deadline.isAfter(now)) {
                    schedule(id, deadline);
                    return;
                }
                try {
                    store.delete(UUID.fromString(id));
                } catch (IOException error) {
                    throw new UncheckedIOException(error);
                }
                db.forget(id, now);
            });
        } catch (RuntimeException error) {
            LoggerFactory.getLogger(FileExpiry.class)
                    .warn(
                            "file.cleanup.failed id={} type={}",
                            id,
                            error.getClass().getSimpleName());
            if (!timer.isShutdown()) schedule(id, clock.instant().plus(Duration.ofMinutes(5)));
        }
    }

    @Override
    public void close() {
        timer.shutdownNow();
    }
}
