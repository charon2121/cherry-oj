package com.cherryoj.limits;

import com.cherryoj.judgingservice.application.CalibrationService;
import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.application.JudgingReadinessService;
import com.cherryoj.judgingservice.config.CoreConfig;
import com.cherryoj.judgingservice.config.JudgingProperties;
import com.cherryoj.judgingservice.formal.FormalProperties;
import com.cherryoj.judgingservice.judge.HttpJudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.limits.LimitsProperties;
import com.cherryoj.judgingservice.limits.PlatformLimits;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgingRepository;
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
public class LimitsModule {}
