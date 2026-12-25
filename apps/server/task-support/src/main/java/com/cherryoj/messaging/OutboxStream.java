package com.cherryoj.messaging;

import com.github.shyiko.mysql.binlog.BinaryLogClient;
import com.github.shyiko.mysql.binlog.event.Event;
import com.github.shyiko.mysql.binlog.event.TableMapEventData;
import com.github.shyiko.mysql.binlog.event.UpdateRowsEventData;
import com.github.shyiko.mysql.binlog.event.WriteRowsEventData;
import com.github.shyiko.mysql.binlog.event.XidEventData;
import com.github.shyiko.mysql.binlog.event.deserialization.EventDeserializer;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

/** 监听 ROW/FULL 的事务提交标记，只把 Outbox 的主键交给投递线程。 */
final class OutboxStream implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(OutboxStream.class);
    private final BinaryLogClient client;
    private final String database;
    private final List<UUID> transaction = new ArrayList<>();
    private final Consumer<UUID> committed;
    private long outboxTableId = -1;
    private boolean failed;

    OutboxStream(BinaryLogClient client, JdbcTemplate jdbc, Consumer<UUID> committed, Runnable disconnected)
            throws Exception {
        this.client = client;
        this.committed = committed;
        database = jdbc.queryForObject("SELECT DATABASE()", String.class);
        var decoder = new EventDeserializer();
        decoder.setCompatibilityMode(EventDeserializer.CompatibilityMode.CHAR_AND_BINARY_AS_BYTE_ARRAY);
        client.setEventDeserializer(decoder);
        // 由复制连接在订阅时读取当前位点，业务 JDBC 账号不需要查看 binlog 的权限。
        client.setKeepAlive(false);
        client.registerEventListener(event -> {
            if (failed) return;
            try {
                receive(event);
            } catch (RuntimeException error) {
                // 连接器会吞掉监听异常并继续读。废弃这条流，由重连流程核对未结清的通知。
                failed = true;
                LOG.warn(
                        "tasks.stream.listener.failed type={}", error.getClass().getSimpleName());
                disconnected.run();
            }
        });
        client.registerLifecycleListener(new BinaryLogClient.AbstractLifecycleListener() {
            @Override
            public void onDisconnect(BinaryLogClient ignored) {
                disconnected.run();
            }

            @Override
            public void onEventDeserializationFailure(BinaryLogClient ignored, Exception error) {
                disconnected.run();
            }

            @Override
            public void onCommunicationFailure(BinaryLogClient ignored, Exception error) {
                disconnected.run();
            }
        });
        try {
            client.connect(10000);
        } catch (Exception e) {
            client.disconnect();
            throw e;
        }
    }

    private void receive(Event event) {
        switch (event.getData()) {
            case TableMapEventData table -> {
                if (database.equals(table.getDatabase()) && "task_outbox".equals(table.getTable())) {
                    outboxTableId = table.getTableId();
                } else if (table.getTableId() == outboxTableId) {
                    outboxTableId = -1;
                }
            }
            case WriteRowsEventData rows
            when rows.getTableId() == outboxTableId -> {
                for (var row : rows.getRows()) collect(row);
            }
            case UpdateRowsEventData rows
            when rows.getTableId() == outboxTableId -> {
                for (var change : rows.getRows()) collect(change.getValue());
            }
            case XidEventData ignored -> {
                transaction.forEach(committed);
                transaction.clear();
                outboxTableId = -1;
            }
            case null, default -> {}
        }
    }

    private void collect(Object[] row) {
        // task_outbox 中的 published_at 与 settled_at 都为空才需要发送。
        if (row[5] != null || row[6] != null) return;
        // MySQL 行事件会省略 BINARY(16) 末尾的 0x00。按列宽右补零，保留原始字节顺序。
        var id = ByteBuffer.allocate(2 * Long.BYTES).put((byte[]) row[0]).rewind();
        transaction.add(new UUID(id.getLong(), id.getLong()));
    }

    @Override
    public void close() throws IOException {
        client.disconnect();
    }
}
