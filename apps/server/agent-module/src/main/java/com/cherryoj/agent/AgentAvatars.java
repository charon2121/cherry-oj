package com.cherryoj.agent;

/** 与 Bot 资料同事务变更文件绑定。使用内置头像时对应文件编号为空。 */
@FunctionalInterface
public interface AgentAvatars {
    void replace(String owner, String botId, String previousFileId, String fileId);
}
