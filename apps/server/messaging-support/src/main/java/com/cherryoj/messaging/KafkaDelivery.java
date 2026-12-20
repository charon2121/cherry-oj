package com.cherryoj.messaging;

import com.cherryoj.messaging.OutboxStore.ClaimedOutbox;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.springframework.kafka.core.KafkaTemplate;
import tools.jackson.databind.ObjectMapper;

/** 在事务外等待 Kafka 确认。载荷和事件校验由各自服务负责。 */
public final class KafkaDelivery {
    private static final Duration LEASE = Duration.ofSeconds(30);
    private static final int ACK_SECONDS = 10;
    // 两个生产者配置的 max.block.ms 为 5s，delivery.timeout.ms 为 15s。
    // 留出同步入队和异步投递时间。超时不代表未送达，消费端仍按事件编号去重。
    private static final long LAST_START_NS = LEASE.minusSeconds(5 + 15).toNanos();
    private final KafkaTemplate<String, String> kafka;
    private final ObjectMapper json;

    public KafkaDelivery(KafkaTemplate<String, String> kafka, ObjectMapper json) {
        this.kafka = kafka;
        this.json = json;
    }

    public void publish(OutboxStore store, String topic, Logger log, String service) {
        long start = System.nanoTime();
        var batch = store.claimOutbox(50, LEASE);
        for (int i = 0; i < batch.size(); i++) {
            var event = batch.get(i);
            // 前面的慢请求可能消耗整批租期。剩余时间不够等待确认时交回未发部分。
            if (System.nanoTime() - start >= LAST_START_NS
                    || Thread.currentThread().isInterrupted()
                    || !publishOne(store, topic, event, log, service)) {
                var remaining = batch.subList(i, batch.size()).stream()
                        .map(ClaimedOutbox::id)
                        .toList();
                store.releaseOutboxLease(remaining, event.leaseToken());
                return;
            }
        }
    }

    private boolean publishOne(OutboxStore store, String topic, ClaimedOutbox event, Logger log, String service) {
        try {
            var record = new ProducerRecord<String, String>(topic, event.key(), event.payload());
            if (event.traceParent() != null)
                record.headers().add("traceparent", event.traceParent().getBytes(StandardCharsets.US_ASCII));
            kafka.send(record).get(ACK_SECONDS, TimeUnit.SECONDS);
            store.markPublished(event.id(), event.leaseToken());
            if (event.attempts() >= OutboxStore.MAX_OUTBOX_ATTEMPTS)
                log.info(
                        "{}.outbox.recovered eventId={} submissionId={} attempts={}",
                        service,
                        event.id(),
                        event.key(),
                        event.attempts() + 1);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        } catch (Exception error) {
            // 异常消息可能包含原始记录。只保存错误类型。
            Throwable cause = error instanceof java.util.concurrent.ExecutionException && error.getCause() != null
                    ? error.getCause()
                    : error;
            String summary = cause.getClass().getSimpleName();
            var failure = store.recordPublishFailure(event.id(), event.leaseToken(), event.attempts(), summary);
            if (failure == OutboxStore.Failure.LEASE_LOST) return false;
            boolean dead = failure == OutboxStore.Failure.DEAD_LETTERED;
            (dead ? log.atError() : log.atWarn())
                    .log(
                            "{}.outbox.{} eventId={} submissionId={} attempts={} error={} nextDelaySeconds={}",
                            service,
                            dead ? "dead_lettered" : "publish.retry",
                            event.id(),
                            event.key(),
                            event.attempts() + 1,
                            summary,
                            OutboxStore.nextDelay(event.attempts()).toSeconds());
        }
        return true;
    }

    public void deadLetter(String topic, String code, ConsumerRecord<String, String> record) {
        String summary = json.writeValueAsString(Map.of(
                "code", code, "topic", record.topic(), "partition", record.partition(), "offset", record.offset()));
        try {
            kafka.send(topic, null, summary).get(ACK_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("dead letter interrupted");
        } catch (Exception error) {
            throw new IllegalStateException("dead letter unavailable");
        }
    }
}
