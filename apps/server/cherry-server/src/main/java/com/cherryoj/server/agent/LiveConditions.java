package com.cherryoj.server.agent;

import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.ConditionWaits;
import com.cherryoj.agent.ConditionWaits.Observation;
import com.cherryoj.contract.States.JobKind;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.problem.application.AuthoringService;

record LiveConditions(JudgeNodeRouter router, AuthoringService authoring) implements ConditionWaits.Probe {
    @Override
    public Observation language(String language, boolean capacity) {
        if (!capacity) return new Observation(router.hasOnline(language) ? "ONLINE" : null, null);
        var snapshot = router.capacity(language, JudgeNodeRouter.Workload.FORMAL);
        return new Observation(snapshot.available() ? "AVAILABLE" : null, snapshot.nextChange());
    }

    @Override
    public Observation job(String problem, String job, boolean verification) {
        var status = authoring.conditionStatus(problem, job, verification ? JobKind.VERIFY : JobKind.BUILD);
        if (status == null) throw AgentException.missing();
        return switch (status) {
            case QUEUED, RUNNING -> new Observation(null, null);
            case SUCCEEDED, FAILED, CANCELLED -> new Observation(status.name(), null);
        };
    }
}
