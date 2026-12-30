package com.cherryoj.server.submissions;

import static com.cherryoj.messaging.TaskMessage.Kind.AUTHORING;

import com.cherryoj.agent.AgentRuntime;
import com.cherryoj.agent.ConditionWaits;
import com.cherryoj.messaging.*;
import com.cherryoj.problem.application.AuthoringAttempts;
import java.time.Instant;
import java.time.LocalDateTime;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;

record AuthoringTasks(
        TaskOutbox outbox,
        ObjectProvider<AuthoringAttempts> jobs,
        ObjectProvider<AgentRuntime> agents,
        ApplicationEventPublisher events,
        @Value("${cherry.tasks.authoring-parallelism}") int concurrency)
        implements TaskHandler, AuthoringAttempts.Events {
    @Override
    public TaskMessage.Kind kind() {
        return AUTHORING;
    }

    @Override
    public void queued(String job, int attempt, LocalDateTime due) {
        outbox.enqueue(AUTHORING, job, attempt, due);
    }

    @Override
    public void settled(String job, int attempt) {
        outbox.settle(AUTHORING, job, attempt);
        agents.ifAvailable(agent -> agent.jobFinished(job));
        events.publishEvent(new ConditionWaits.JobChanged(job));
    }

    @Override
    public void defer(String job, int attempt, LocalDateTime due) {
        outbox.defer(AUTHORING, job, attempt, due);
    }

    @Override
    public Instant recover(TaskMessage message) {
        return jobs.getObject().recover(message.taskId().toString(), message.attemptNo());
    }

    @Override
    public void handle(TaskMessage message, Runnable claimed) {
        jobs.getObject().execute(message.taskId().toString(), message.attemptNo(), claimed);
    }
}
