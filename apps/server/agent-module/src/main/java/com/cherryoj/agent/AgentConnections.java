package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;

import com.cherryoj.agent.AgentDtos.Config;
import com.cherryoj.agent.AgentDtos.ConfigUpdate;
import com.cherryoj.agent.AgentRows.ConnectionRow;
import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.agent.model.ModelEndpoint;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.error.FailureKind;
import java.util.Objects;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** 一个管理员的 Bot 共用连接。密钥不进入 Bot、对话或任务快照。 */
public class AgentConnections {
    private final AgentStore store;
    private final AgentMapper db;
    private final AgentKeyVault keys;
    private final Tools tools;

    public AgentConnections(AgentStore store, AgentKeyVault keys, Tools tools) {
        this.store = store;
        this.db = store.db;
        this.keys = keys;
        this.tools = tools;
    }

    public Config config(String owner) {
        var row = db.connection(owner);
        boolean tasks = store.events.enabled();
        return new Config(
                tasks && available(row),
                tasks,
                row == null ? null : row.baseUrl(),
                row == null ? null : row.model(),
                row != null && row.configured(),
                row == null ? 0 : row.version(),
                store.events.sandboxEnabled(),
                tools.catalog());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config save(String owner, ConfigUpdate change) {
        String address;
        try {
            address = ModelEndpoint.normalize(change.baseUrl());
        } catch (IllegalArgumentException invalidUrl) {
            throw invalid("请填写公网 HTTPS 模型服务地址，去掉凭据、查询参数和片段。");
        }
        if (change.model() == null || !change.model().matches("[!-~]{1,128}")) throw invalid("请检查模型名称。");
        var key = change.apiKey();
        if (key == null || !key.matches("[!-~]{0,4096}")) throw invalid("请检查 API Key。");
        var previous = lock(owner, change.version());
        boolean replacing = !address.equals(previous.baseUrl());
        byte[] encrypted;
        if (key.isEmpty()) {
            if (replacing || !available(previous)) throw invalid("请为此地址填写 API Key。");
            encrypted = previous.encryptedKey();
        } else {
            try {
                encrypted = keys.encrypt(owner, address, key);
            } catch (IllegalStateException failed) {
                throw new AgentException(FailureKind.UNAVAILABLE, "AGENT_UNAVAILABLE", "无法保存 API Key，请检查服务端密钥文件。");
            }
        }
        replace(previous, address, change.model(), encrypted);
        return config(owner);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void delete(String owner, long version) {
        var previous = lock(owner, version);
        if (previous.configured()) replace(previous, null, null, null);
    }

    private ConnectionRow lock(String owner, long version) {
        if (version < 0) throw invalid("连接版本无效。");
        // 首次保存也按同一行串行，清除后保留递增的版本。
        db.lockConnection(owner, store.now());
        var current = db.connection(owner);
        if (current.version() != version) throw conflict("模型连接已变更，请重新核对。");
        return current;
    }

    private void replace(ConnectionRow previous, String baseUrl, String model, byte[] encrypted) {
        String owner = previous.ownerId();
        // 先持有连接写锁，再锁定会话。新消息和新订阅按相同顺序取共享锁，避免遗漏刚创建的任务。
        if (!Objects.equals(previous.baseUrl(), baseUrl)) {
            for (var chat : db.activeChats(owner)) store.cancelAll(owner, chat, "模型连接已变更，原任务已停止。");
        }
        if (db.updateConnection(owner, baseUrl, model, encrypted, previous.version(), store.now()) != 1)
            throw conflict("模型连接已变更，请重新核对。");
    }

    boolean available(ConnectionRow row) {
        if (row == null || !row.configured()) return false;
        try {
            open(row);
            return true;
        } catch (AgentException unreadable) {
            // 仍允许本人清除或重新输入密钥。
            return false;
        }
    }

    AgentModel.Connection open(ConnectionRow row) {
        try {
            String key = keys.decrypt(row.ownerId(), row.baseUrl(), row.encryptedKey());
            return new AgentModel.Connection(row.baseUrl(), row.model(), key);
        } catch (IllegalStateException failed) {
            throw new AgentException(FailureKind.UNAVAILABLE, "AGENT_UNAVAILABLE", "无法读取 API Key，请重新配置模型连接。");
        }
    }
}
