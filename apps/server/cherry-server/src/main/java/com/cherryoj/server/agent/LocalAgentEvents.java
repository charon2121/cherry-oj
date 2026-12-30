package com.cherryoj.server.agent;

import static com.cherryoj.messaging.TaskMessage.Kind.AGENT;

import com.cherryoj.account.application.UserAdministrationService;
import com.cherryoj.agent.*;
import com.cherryoj.messaging.TaskOutbox;
import com.cherryoj.problem.application.AuthoringService;
import java.time.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;

record LocalAgentEvents(
        ObjectProvider<TaskOutbox> outbox,
        UserAdministrationService accounts,
        AgentStream stream,
        ObjectProvider<AuthoringService> jobs,
        ObjectProvider<DataVerificationTools> verification,
        @Value("${cherry.agent.sandbox-enabled:false}") boolean sandbox)
        implements AgentEvents {
    @Override
    public boolean enabled() {
        return outbox.getIfAvailable() != null;
    }

    @Override
    public boolean sandboxEnabled() {
        return enabled() && sandbox;
    }

    @Override
    public boolean administrator(String id) {
        return accounts.isActiveAdministrator(id);
    }

    @Override
    public void enqueue(String step, int attempt, Instant due) {
        outbox.getObject().enqueue(AGENT, step, attempt, LocalDateTime.ofInstant(due, ZoneOffset.UTC));
    }

    @Override
    public void settle(String step, int attempt) {
        outbox.ifAvailable(o -> o.settle(AGENT, step, attempt));
    }

    @Override
    public void publish(String owner, AgentDtos.Event event) {
        stream.publish(owner, event);
    }

    @Override
    public Tools.Outcome jobResult(String tool, String problem, String job) {
        if (DataChecks.TOOL.equals(tool)) return verification.getObject().result(problem, job);
        return BuildResult.from(problem, jobs.getObject().get(problem, job));
    }
}
