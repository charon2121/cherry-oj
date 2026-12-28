package com.cherryoj.messaging;

import com.rabbitmq.client.Connection;
import com.rabbitmq.client.ConnectionFactory;
import java.util.UUID;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;

public final class RabbitBroker extends GenericContainer<RabbitBroker> {
    private final String user = UUID.randomUUID().toString();
    private final String password = UUID.randomUUID().toString();

    public RabbitBroker() {
        super("rabbitmq:4.2-alpine");
        withEnv("RABBITMQ_DEFAULT_USER", user);
        withEnv("RABBITMQ_DEFAULT_PASS", password);
        withExposedPorts(5672);
        // Docker 可能先开放端口，此时 AMQP 握手还会被重置。
        waitingFor(Wait.forLogMessage(".*Server startup complete.*", 1));
    }

    public String uri() {
        return "amqp://" + user + ":" + password + "@" + getHost() + ":" + getMappedPort(5672);
    }

    Connection connect() throws Exception {
        return factory().newConnection();
    }

    ConnectionFactory factory() {
        var factory = new ConnectionFactory();
        factory.setHost(getHost());
        factory.setPort(getMappedPort(5672));
        factory.setUsername(user);
        factory.setPassword(password);
        factory.setAutomaticRecoveryEnabled(false);
        factory.setConnectionTimeout(5000);
        factory.setChannelRpcTimeout(5000);
        return factory;
    }
}
