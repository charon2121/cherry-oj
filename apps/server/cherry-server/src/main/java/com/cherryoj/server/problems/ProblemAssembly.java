package com.cherryoj.server.problems;

import com.cherryoj.judgingservice.api.JudgeNodeController;
import com.cherryoj.judgingservice.application.JudgeNodeRegistry;
import com.cherryoj.judgingservice.config.JudgeNodeProperties;
import com.cherryoj.judgingservice.config.JudgeNodeSecurityConfig;
import com.cherryoj.limits.LimitsModule;
import com.cherryoj.problem.ProblemModule;
import com.cherryoj.problemservice.config.AuthoringProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Import({ProblemModule.class, LimitsModule.class, LocalJudging.class, LocalTestData.class})
public class ProblemAssembly {
    // 任务消费者未接入时，不接受会永久停留在队列中的构建或模型任务。
    @Bean
    @ConditionalOnProperty(name = "cherry.tasks.enabled", havingValue = "false", matchIfMissing = true)
    AuthoringProperties authoringProperties() {
        return new AuthoringProperties(null, null, null, null, null, null);
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnProperty(prefix = "cherry.judging.node", name = "enabled", havingValue = "true")
    @EnableConfigurationProperties(JudgeNodeProperties.class)
    @Import({JudgeNodeController.class, JudgeNodeRegistry.class, JudgeNodeSecurityConfig.class})
    static class NodeRegistration {}
}
