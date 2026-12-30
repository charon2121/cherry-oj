package com.cherryoj.server.agent;

import com.cherryoj.agent.*;
import com.cherryoj.agent.model.ResponsesModel;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States.AgentTriggerKind;
import com.cherryoj.judging.application.DriverVerifier;
import com.cherryoj.server.nodes.NodeRegistered;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.mybatis.spring.annotation.MapperScan;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.*;
import org.springframework.context.event.EventListener;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@MapperScan(basePackageClasses = AgentMapper.class, annotationClass = Mapper.class)
@Import({
    AgentStore.class,
    AgentConnections.class,
    AgentService.class,
    AgentRuntime.class,
    ConversationTools.class,
    BusinessResources.class,
    EnvironmentTools.class,
    ConditionWaits.class,
    LiveConditions.class,
    ConditionSignals.class,
    LocalAgentEvents.class,
    AgentTasks.class,
    AgentStream.class,
    NodeNotifications.class,
    ProblemTools.class,
    ProblemLanguageTools.class,
    DriverChecks.class,
    DataChecks.class,
    DataVerificationTools.class,
    DriverVerifier.class,
    DriverEvidence.class,
    DriverVerificationTools.class,
    ProblemDeliveryTools.class,
    AuthoringTools.class,
    TestDataTools.class,
    OperationsTools.class,
    ExecutionTools.class
})
public class AgentAssembly {
    @Bean
    ResponsesModel responsesModel(ObjectMapper json) {
        return new ResponsesModel(json);
    }

    @Bean
    AgentKeyVault agentKeyVault(@Value("${cherry.agent.key-file}") String path) {
        return new AgentKeyVault(Path.of(path));
    }

    @Bean
    Tools agentTools(ObjectMapper json, List<Tools.Provider> providers) {
        return new Tools(json, providers);
    }
}

record NodeNotifications(AgentRuntime runtime) {
    @EventListener
    public void registered(NodeRegistered signal) {
        // 订阅不参与节点注册的成功判定。已入队的工作由 Outbox 接管。
        try {
            runtime.signal(AgentTriggerKind.NODE_REGISTERED, "有判题节点注册", Duration.ofHours(1));
        } catch (RuntimeException error) {
            LoggerFactory.getLogger(NodeNotifications.class)
                    .warn("agent.subscription.failed type={}", error.getClass().getSimpleName());
        }
    }
}
