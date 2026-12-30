package com.cherryoj.agent;

/** 与 Bot 资料同事务变更文件绑定。使用内置头像时对应文件编号为空。 */
public interface AgentAvatars {
    void replace(String owner, String botId, String previousFileId, String fileId);

    /** 在事务外准备独立的未绑定头像，随后与新 Bot 一起绑定。 */
    String copy(String owner, String sourceBotId, String fileId);
}
