package com.cherryoj.server.agent;

import static com.cherryoj.messaging.TaskMessage.Kind.AGENT;

import com.cherryoj.agent.ConditionWaits;
import com.cherryoj.judging.api.NodeAvailability;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.messaging.TaskDelivery;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.event.TransactionalEventListener;

record ConditionSignals(ObjectProvider<TaskDelivery> delivery, JudgeNodeRouter router, ConditionWaits waits) {
    @TransactionalEventListener
    public void changed(NodeAvailability node) {
        // 多语言节点的槽位是共享的，不能只唤醒刚结束的语言。
        delivery.ifAvailable(d -> d.recheck(AGENT, () -> waits.affectedLanguages(router.languages(node.nodeId()))));
    }

    @TransactionalEventListener
    public void finished(ConditionWaits.JobChanged job) {
        delivery.ifAvailable(d -> d.recheck(AGENT, () -> waits.affectedJob(job.id())));
    }
}
