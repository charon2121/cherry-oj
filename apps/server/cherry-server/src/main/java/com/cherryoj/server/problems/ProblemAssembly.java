package com.cherryoj.server.problems;

import com.cherryoj.judging.JudgingModule;
import com.cherryoj.judging.trial.VerificationTrials;
import com.cherryoj.problem.ProblemModule;
import com.cherryoj.problem.application.VerificationRunner;
import com.cherryoj.problem.config.AuthoringProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Import({ProblemModule.class, JudgingModule.class, LocalJudging.class, LocalTestData.class, VerificationTrials.class})
public class ProblemAssembly {
    @Bean
    VerificationRunner verificationRunner(VerificationTrials trials) {
        return trials::run;
    }

    // 任务消费者未接入时，不接受会永久停留在队列中的构建或模型任务。
    @Bean
    @ConditionalOnProperty(name = "cherry.tasks.enabled", havingValue = "false", matchIfMissing = true)
    AuthoringProperties authoringProperties() {
        return new AuthoringProperties(null, null, null, null, null, null);
    }
}
