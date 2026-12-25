package com.cherryoj.server.submissions;

import com.cherryoj.judgingservice.formal.EventJudge;
import com.cherryoj.judgingservice.formal.FormalAttemptRunner;
import com.cherryoj.messaging.*;
import com.cherryoj.persistence.UuidV7;
import com.cherryoj.problemservice.config.AuthoringProperties;
import com.github.shyiko.mysql.binlog.BinaryLogClient;
import com.rabbitmq.client.ConnectionFactory;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "cherry.tasks.enabled", havingValue = "true")
@EnableConfigurationProperties({TaskAssembly.Settings.class, AuthoringProperties.class})
@Import({
    LocalDispatch.class,
    JudgeTasks.class,
    EventJudge.class,
    FormalAttemptRunner.class,
    AuthoringTasks.class,
    com.cherryoj.problemservice.application.AuthoringAttempts.class
})
class TaskAssembly {
    @ConfigurationProperties("cherry.tasks")
    record Settings(
            String rabbitUri,
            String mysqlHost,
            int mysqlPort,
            String replicationUser,
            String replicationPassword,
            long serverId) {
        Settings {
            if (rabbitUri == null
                    || rabbitUri.isBlank()
                    || mysqlHost == null
                    || mysqlHost.isBlank()
                    || mysqlPort < 1
                    || mysqlPort > 65535
                    || replicationUser == null
                    || replicationUser.isBlank()
                    || replicationPassword == null
                    || replicationPassword.isBlank()
                    || serverId < 1
                    || serverId > 4294967295L)
                throw new IllegalArgumentException("Task delivery configuration required");
        }

        @Override
        public String toString() {
            return "TaskSettings[private]";
        }
    }

    @Bean
    TaskOutbox outbox(JdbcTemplate jdbc, UuidV7 ids) {
        return new TaskOutbox(jdbc, ids);
    }

    @Bean(initMethod = "start", destroyMethod = "close")
    TaskDelivery delivery(Settings settings, JdbcTemplate jdbc, TaskOutbox outbox, List<TaskHandler> handlers) {
        var factory = new ConnectionFactory();
        try {
            factory.setUri(settings.rabbitUri());
        } catch (Exception invalid) {
            throw new IllegalArgumentException("Invalid RabbitMQ address");
        }
        factory.setAutomaticRecoveryEnabled(false);
        factory.setConnectionTimeout(5000);
        factory.setChannelRpcTimeout(5000);
        factory.setRequestedHeartbeat(15);
        return new TaskDelivery(
                jdbc,
                outbox,
                () -> {
                    var client = new BinaryLogClient(
                            settings.mysqlHost(),
                            settings.mysqlPort(),
                            settings.replicationUser(),
                            settings.replicationPassword());
                    client.setServerId(settings.serverId());
                    return client;
                },
                factory,
                handlers);
    }
}
