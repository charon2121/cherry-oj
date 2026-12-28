package com.cherryoj.server.submissions;

import com.cherryoj.id.UuidV7;
import com.cherryoj.judging.formal.EventJudge;
import com.cherryoj.judging.formal.FormalAttemptRunner;
import com.cherryoj.messaging.*;
import com.cherryoj.problem.config.AuthoringProperties;
import com.rabbitmq.client.ConnectionFactory;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "cherry.tasks.enabled", havingValue = "true")
@EnableConfigurationProperties({TaskAssembly.Settings.class, AuthoringProperties.class})
@Import({
    LocalDispatch.class,
    JudgeTasks.class,
    EventJudge.class,
    FormalAttemptRunner.class,
    AuthoringTasks.class,
    com.cherryoj.problem.application.AuthoringAttempts.class
})
class TaskAssembly {
    @ConfigurationProperties("cherry.tasks")
    record Settings(String rabbitUri) {
        Settings {
            if (rabbitUri == null || rabbitUri.isBlank())
                throw new IllegalArgumentException("Task delivery requires a RabbitMQ URI");
        }

        @Override
        public String toString() {
            return "TaskSettings[private]";
        }
    }

    @Bean
    TaskOutbox outbox(JdbcTemplate jdbc, UuidV7 ids, PlatformTransactionManager transactions) {
        return new TaskOutbox(jdbc, ids, transactions);
    }

    @Bean(initMethod = "start", destroyMethod = "close")
    TaskDelivery delivery(Settings settings, TaskOutbox outbox, List<TaskHandler> handlers) {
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
        return new TaskDelivery(outbox, factory, handlers);
    }
}
