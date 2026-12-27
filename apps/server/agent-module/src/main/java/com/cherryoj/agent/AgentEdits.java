package com.cherryoj.agent;

/** 题目模块持有题面快照。助手只读取变更概要，撤销时由原模块核对版本。 */
public interface AgentEdits {
    AgentDtos.Edit describe(String owner, String botId, String actionId);

    void revert(String owner, String botId, String actionId, long version);
}
