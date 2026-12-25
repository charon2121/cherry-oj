package com.cherryoj.messaging;

import com.github.shyiko.mysql.binlog.BinaryLogClient;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.mysql.MySQLContainer;

final class TaskChangeStream implements AutoCloseable {
    private final LinkedBlockingQueue<UUID> committed = new LinkedBlockingQueue<>();
    private final OutboxStream stream;

    TaskChangeStream(MySQLContainer mysql, JdbcTemplate jdbc) throws Exception {
        var client = new BinaryLogClient(mysql.getHost(), mysql.getMappedPort(3306), "root", mysql.getPassword());
        client.setServerId(9173);
        stream = new OutboxStream(client, jdbc, committed::add, () -> {});
    }

    UUID nextCommit() throws InterruptedException {
        // 等待订阅回调，不定时向 MySQL 发请求。
        var id = committed.poll(10, TimeUnit.SECONDS);
        if (id == null) throw new AssertionError("No committed Outbox notification");
        return id;
    }

    @Override
    public void close() throws IOException {
        stream.close();
    }
}
