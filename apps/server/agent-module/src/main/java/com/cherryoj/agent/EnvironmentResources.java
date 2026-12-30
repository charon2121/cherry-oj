package com.cherryoj.agent;

import java.util.List;
import java.util.function.Predicate;
import tools.jackson.databind.JsonNode;

/** 领域适配器只返回已获授权的摘要。页码与业务限制独立于模型窗口。 */
public interface EnvironmentResources {
    record Query(
            String method,
            String type,
            String id,
            String problemId,
            String query,
            String compareId,
            int offset,
            int limit) {}

    record Page(String source, String version, boolean stale, List<JsonNode> items, boolean hasMore) {}

    /** 是否有已知定位条件且当前授权可读的相关资源。未知时不强制要求模型先调查。 */
    default boolean canInvestigate(String method, String problemId, Predicate<String> allowed) {
        return false;
    }

    Page read(Tools.Scope scope, Query query);
}
