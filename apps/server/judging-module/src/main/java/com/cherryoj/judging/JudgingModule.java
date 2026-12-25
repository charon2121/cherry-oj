package com.cherryoj.judging;

import com.cherryoj.judging.application.CalibrationService;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.application.JudgingReadinessService;
import com.cherryoj.judging.config.CoreConfig;
import com.cherryoj.judging.config.JudgingProperties;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.HttpJudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.limits.LimitsProperties;
import com.cherryoj.judging.limits.PlatformLimits;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import com.cherryoj.judging.persistence.JudgingRepository;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/** 只装配出题需要的同步能力，单独控制节点注册入口。 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({FormalProperties.class, JudgingProperties.class, LimitsProperties.class})
@Import({
    CoreConfig.class,
    JudgeNodeRepository.class,
    JudgingRepository.class,
    PlatformLimits.class,
    LanguageCatalog.class,
    HttpJudgeGateway.class,
    JudgeNodeRouter.class,
    JudgingReadinessService.class,
    CalibrationService.class
})
public class JudgingModule {}
