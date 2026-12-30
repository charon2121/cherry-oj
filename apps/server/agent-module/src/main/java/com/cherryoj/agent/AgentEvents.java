package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.Event;
import java.time.Instant;

/** 单体装配层提供的能力。队列写入属于调用方事务，界面提示只在提交后发送。 */
public interface AgentEvents {
    boolean enabled();

    boolean sandboxEnabled();

    boolean administrator(String id);

    void enqueue(String step, int attempt, Instant due);

    void settle(String step, int attempt);

    void publish(String owner, Event event);

    Tools.Outcome jobResult(String tool, String problemId, String jobId);
}
