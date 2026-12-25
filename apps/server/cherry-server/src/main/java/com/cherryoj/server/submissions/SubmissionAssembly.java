package com.cherryoj.server.submissions;

import com.cherryoj.judgingservice.application.ExecutionProfileService;
import com.cherryoj.judgingservice.trial.CustomRunProperties;
import com.cherryoj.judgingservice.trial.CustomRunService;
import com.cherryoj.submissionservice.application.SubmissionDispatch;
import com.cherryoj.submissionservice.application.SubmissionService;
import com.cherryoj.submissionservice.messaging.SubmissionResults;
import com.cherryoj.submissionservice.persistence.SubmissionRecords;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@EnableConfigurationProperties(CustomRunProperties.class)
@MapperScan(basePackageClasses = SubmissionRecords.class)
@Import({
    TaskAssembly.class,
    SubmissionService.class,
    SubmissionResults.class,
    LocalPrerequisites.class,
    ExecutionProfileService.class,
    CustomRunService.class
})
public class SubmissionAssembly {
    @Bean
    @ConditionalOnProperty(name = "cherry.tasks.enabled", havingValue = "false", matchIfMissing = true)
    SubmissionDispatch paused() {
        return (event, input, profile, trace, parent) -> {
            throw new IllegalStateException("Task delivery is disabled");
        };
    }
}
