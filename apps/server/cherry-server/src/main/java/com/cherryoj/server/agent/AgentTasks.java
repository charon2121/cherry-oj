package com.cherryoj.server.agent;

import com.cherryoj.agent.AgentRuntime;
import com.cherryoj.messaging.*;
import java.time.Instant;
import org.springframework.beans.factory.ObjectProvider;

record AgentTasks(ObjectProvider<AgentRuntime> runtime) implements TaskHandler {
    @Override
    public TaskMessage.Kind kind() {
        return TaskMessage.Kind.AGENT;
    }

    @Override
    public int concurrency() {
        return 4;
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
