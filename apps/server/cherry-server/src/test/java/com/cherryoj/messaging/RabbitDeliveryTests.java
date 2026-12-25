package com.cherryoj.messaging;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.junit.jupiter.api.Assertions.*;

import com.rabbitmq.client.AMQP;
import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Delivery;
import com.rabbitmq.client.MessageProperties;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
class RabbitDeliveryTests {
    @Container
    static final RabbitBroker RABBIT = new RabbitBroker();

    @Test
    void missingRouteIsReturnedEvenWhenBrokerConfirmsPublish() throws Exception {
        try (var connection = RABBIT.connect();
                var publisher = connection.createChannel()) {
            publisher.confirmSelect();
            var replyCode = new AtomicInteger();
            publisher.addReturnListener(returned -> replyCode.set(returned.getReplyCode()));
            publisher.basicPublish(
                    "", UUID.randomUUID().toString(), true, MessageProperties.PERSISTENT_TEXT_PLAIN, new byte[0]);
            publisher.waitForConfirmsOrDie(5000);
            // 无法路由也会收到发布确认。只有同时核对退回结果，才能决定是否完成投递。
            assertEquals(AMQP.NO_ROUTE, replyCode.get());
        }
    }

    @Test
    void abortBeforeAckRedeliversToAnotherSubscriber() throws Exception {
        byte[] id = UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8);
        try (var connection = RABBIT.connect();
                var publisher = connection.createChannel()) {
            String queue = declareQueue(publisher);
            publisher.confirmSelect();
            var first = RABBIT.connect();
            try {
                var pending = subscribe(first.createChannel(), queue);
                publisher.basicPublish("", queue, true, MessageProperties.PERSISTENT_TEXT_PLAIN, id);
                publisher.waitForConfirmsOrDie(5000);
                var delivery = pending.get(10, SECONDS);
                assertFalse(delivery.getEnvelope().isRedeliver());
                assertArrayEquals(id, delivery.getBody());
            } finally {
                first.abort(1000);
            }

            try (var replacement = connection.createChannel()) {
                var replay = subscribe(replacement, queue).get(10, SECONDS);
                assertTrue(replay.getEnvelope().isRedeliver());
                assertArrayEquals(id, replay.getBody());
                replacement.basicAck(replay.getEnvelope().getDeliveryTag(), false);
            }
        }
    }

    @Test
    void fullSubscriberLeavesWorkForOtherConsumers() throws Exception {
        try (var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var busy = connection.createChannel();
                var available = connection.createChannel()) {
            String queue = declareQueue(publisher);
            String independent = declareQueue(publisher);
            busy.basicQos(1);
            publisher.confirmSelect();
            var first = subscribe(busy, queue);
            publisher.basicPublish("", queue, true, MessageProperties.PERSISTENT_TEXT_PLAIN, new byte[] {1});
            var held = first.get(10, SECONDS);
            assertArrayEquals(new byte[] {1}, held.getBody());

            // 首个订阅者占满自己的预取额度。第二条消息在新订阅建立前已经发布。
            publisher.basicPublish("", queue, true, MessageProperties.PERSISTENT_TEXT_PLAIN, new byte[] {2});
            publisher.basicPublish("", independent, true, MessageProperties.PERSISTENT_TEXT_PLAIN, new byte[] {3});
            publisher.waitForConfirmsOrDie(5000);
            var other = subscribe(available, independent).get(10, SECONDS);
            assertArrayEquals(new byte[] {3}, other.getBody());
            available.basicAck(other.getEnvelope().getDeliveryTag(), false);
            var next = subscribe(available, queue).get(10, SECONDS);
            assertArrayEquals(new byte[] {2}, next.getBody());
            available.basicAck(next.getEnvelope().getDeliveryTag(), false);
            busy.basicAck(held.getEnvelope().getDeliveryTag(), false);
        }
    }

    private String declareQueue(Channel publisher) throws Exception {
        String name = UUID.randomUUID().toString();
        publisher.queueDeclare(name, true, false, false, Map.of("x-queue-type", "quorum"));
        return name;
    }

    private CompletableFuture<Delivery> subscribe(Channel channel, String queue) throws Exception {
        var pending = new CompletableFuture<Delivery>();
        channel.basicConsume(queue, false, (tag, delivery) -> pending.complete(delivery), tag -> pending.cancel(false));
        return pending;
    }
}
