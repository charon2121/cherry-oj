package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.WorkspaceLanguage;
import java.util.List;
import java.util.Map;

/** 独立于模型描述，只核对当前业务事实。 */
public interface ProblemDelivery {
    record Evidence(int testcaseCount, boolean ready, boolean published, List<WorkspaceLanguage> languages) {
        public boolean limitsReady() {
            return !languages.isEmpty() && languages.stream().allMatch(WorkspaceLanguage::limitsReady);
        }
    }

    /** 仅供接单时在服务端辨认已登记的编号和显示名，不包含运行配置。 */
    Map<String, String> languageNames();

    List<String> targets(String problemId, boolean allAvailable);

    Evidence inspect(String problemId, Tools.Scope scope, List<String> targets);
}
