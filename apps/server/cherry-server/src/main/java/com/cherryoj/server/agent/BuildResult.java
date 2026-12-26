package com.cherryoj.server.agent;

import com.cherryoj.agent.Tools.Outcome;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.problem.application.AuthoringService.JobDetail;
import com.cherryoj.problem.storage.TestDataMetadata;

/** 模型只看任务标识和确定的验题结论。报告、生成器输出、测试内容保留在题目工作台。 */
final class BuildResult {
    private BuildResult() {}

    static Outcome from(String problem, JobDetail detail) {
        var job = detail.job();
        boolean waiting = job.status() == JobStatus.QUEUED || job.status() == JobStatus.RUNNING;
        boolean success = job.status() == JobStatus.SUCCEEDED;
        var summary = switch (job.status()) {
            case QUEUED, RUNNING -> "已交给出题执行器";
            case CANCELLED -> "构建已取消";
            case FAILED -> "构建失败";
            case SUCCEEDED -> job.mode() == null ? "独立验题通过" : "答案已生成，未独立验题";
        };
        var result = new StringBuilder("problemId=")
                .append(problem)
                .append(" jobId=")
                .append(job.id())
                .append(" status=")
                .append(job.status())
                .append(" stage=")
                .append(job.stage())
                .append(" rowVersion=")
                .append(job.rowVersion());
        if (detail.errorCode() != null) result.append(" error=").append(detail.errorCode());
        if (success && detail.buildResult() != null) {
            var data = detail.buildResult();
            String digest = data.path("testDataDigest").stringValue("");
            if (TestDataMetadata.validDigest(digest))
                result.append(" testDataDigest=").append(digest);
            result.append(" testcaseCount=")
                    .append(data.path("testcaseCount").asInt(0))
                    .append(" applied=")
                    .append(job.appliedAt() != null);
        }
        return new Outcome(summary, result.toString(), problem, job.id(), waiting, !waiting && !success);
    }
}
