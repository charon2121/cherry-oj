package com.cherryoj.server.agent;

import com.cherryoj.agent.AgentRuntime;
import com.cherryoj.messaging.*;
import java.time.Instant;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;

record AgentTasks(
        ObjectProvider<AgentRuntime> runtime,
        @Value("${cherry.tasks.agent-parallelism}") int concurrency) implements TaskHandler {
    @Override
    public TaskMessage.Kind kind() {
        return TaskMessage.Kind.AGENT;
    }

    @Override
    public Instant recover(TaskMessage message) {
        return runtime.getObject().recover(message.taskId().toString(), message.attemptNo());
    }

    @Override
    public void handle(TaskMessage message, Runnable claimed) {
        runtime.getObject().execute(message.taskId().toString(), message.attemptNo(), claimed);
    }
}
