package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.*;

import com.rabbitmq.client.*;
import java.io.IOException;
import java.util.Collection;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** 一个发布通道，每个执行槽一个订阅通道。各通道只在自己的串行回调里操作。 */
final class RabbitTasks implements AutoCloseable {
    interface Consumer {
        void deliver(TaskHandler handler, TaskMessage message);
    }

    private static final Logger LOG = LoggerFactory.getLogger(RabbitTasks.class);
    private static final AMQP.BasicProperties JSON_PROPERTIES = MessageProperties.PERSISTENT_BASIC
            .builder()
            .contentType("application/json")
            .contentEncoding("UTF-8")
            .build();
    private static final String EXCHANGE = TRANSPORT.required("exchange").asString();
    private final Connection connection;
    private final Channel publisher;
    private final AtomicBoolean returned = new AtomicBoolean();

    RabbitTasks(
            ConnectionFactory factory,
            ExecutorService callbacks,
            Collection<TaskHandler> handlers,
            Consumer consumer,
            Runnable failed)
            throws Exception {
        connection = factory.newConnection(callbacks, "cherry-tasks");
        try {
            connection.addShutdownListener(reason -> {
                if (!reason.isInitiatedByApplication()) failed.run();
            });
            publisher = channel(failed);
            publisher.exchangeDeclare(
                    EXCHANGE, TRANSPORT.required("exchangeType").asString(), true);
            publisher.confirmSelect();
            publisher.addReturnListener(reply -> returned.set(true));
            for (var handler : handlers) {
                String queue = route(handler.kind());
                publisher.queueDeclare(
                        queue,
                        true,
                        false,
                        false,
                        Map.of("x-queue-type", TRANSPORT.required("queueType").asString()));
                publisher.queueBind(queue, EXCHANGE, queue);
                for (int slot = 0; slot < handler.concurrency(); slot++) {
                    var channel = channel(failed);
                    channel.basicQos(1);
                    channel.basicConsume(
                            queue,
                            false,
                            (tag, delivery) -> {
                                var envelope = delivery.getEnvelope();
                                byte[] bytes = delivery.getBody();
                                try {
                                    var message = decode(queue, bytes);
                                    if (message.isEmpty()
                                            || !EXCHANGE.equals(envelope.getExchange())
                                            || !queue.equals(envelope.getRoutingKey())) {
                                        LOG.warn("tasks.invalid queue={} bytes={}", queue, bytes.length);
                                        channel.basicReject(envelope.getDeliveryTag(), false);
                                        return;
                                    }
                                    consumer.deliver(handler, message.get());
                                    channel.basicAck(envelope.getDeliveryTag(), false);
                                } catch (RuntimeException | IOException error) {
                                    // 业务故障不能作为非法消息丢弃。关闭连接后由 broker 重投未确认消息。
                                    LOG.warn(
                                            "tasks.consume.failed queue={} type={}",
                                            queue,
                                            error.getClass().getSimpleName());
                                    failed.run();
                                }
                            },
                            tag -> failed.run());
                }
            }
        } catch (Exception failure) {
            close();
            throw failure;
        }
    }

    private Channel channel(Runnable failed) throws IOException {
        var channel = connection.createChannel();
        channel.addShutdownListener(reason -> {
            if (!reason.isInitiatedByApplication()) failed.run();
        });
        return channel;
    }

    boolean publish(TaskMessage message) throws Exception {
        returned.set(false);
        publisher.basicPublish(EXCHANGE, route(message.kind()), true, JSON_PROPERTIES, JSON.writeValueAsBytes(message));
        publisher.waitForConfirmsOrDie(5000);
        return !returned.get();
    }

    @Override
    public void close() {
        connection.abort(1000);
    }
}
