package com.cherryoj.messaging;

import java.time.Instant;

/** 订阅方完成业务事务或持久化后续安排后才能返回。 */
public interface TaskHandler {
    TaskMessage.Kind kind();

    int concurrency();

    void handle(TaskMessage message, Runnable claimed);
    /** 只复查这次尝试的期限和租约。没有待触发的动作时返回 null。 */
    Instant recover(TaskMessage message);
}
