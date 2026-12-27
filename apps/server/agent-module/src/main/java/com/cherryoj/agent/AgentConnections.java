package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentStore.*;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentRows.BotRow;
import com.cherryoj.agent.AgentRows.ConnectionRow;
import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.agent.model.ModelEndpoint;
import com.cherryoj.agent.persistence.ModelProfileMapper;
import com.cherryoj.agent.persistence.ModelProfileMapper.Directory;
import com.cherryoj.error.FailureKind;
import java.util.Objects;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** 连接目录按管理员隔离。Bot 只保存可选的固定连接编号，任务和聊天都不保存密钥。 */
public class AgentConnections {
    private static final int MAX_PROFILES = 32;
    private static final int MAX_NAME = 60;
    private final AgentStore store;
    private final ModelProfileMapper db;
    private final AgentKeyVault keys;
    private final Tools tools;

    public AgentConnections(AgentStore store, ModelProfileMapper db, AgentKeyVault keys, Tools tools) {
        this.store = store;
        this.db = db;
        this.keys = keys;
        this.tools = tools;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Config config(String owner) {
        var directory = db.directory(owner);
        var defaultId = directory == null ? null : directory.defaultConnectionId();
        var connections = db.profiles(owner).stream()
                .map(row -> new Connection(
                        row.id(), row.name(), row.baseUrl(), row.model(), row.configured(), available(row)))
                .toList();
        var selected = connections.stream()
                .filter(c -> c.id().equals(defaultId))
                .findFirst()
                .orElse(null);
        boolean tasks = store.events.enabled();
        return new Config(
                tasks && selected != null && selected.available(),
                tasks,
                selected == null ? null : selected.baseUrl(),
                selected == null ? null : selected.model(),
                selected != null && selected.hasApiKey(),
                directory == null ? 0 : directory.version(),
                store.events.sandboxEnabled(),
                tools.catalog(),
                defaultId,
                connections);
    }

    // Bot 设置、发送消息、订阅先锁目录，再锁 Bot 和聊天，避免跨地址切换遗漏新工作。
    void share(String owner) {
        db.share(owner);
    }

    void validateSelection(String owner, String id) {
        if (id != null) require(db.resolve(owner, uuid(id)));
    }

    ConnectionRow resolve(BotRow bot) {
        return db.resolve(bot.ownerId(), bot.connectionId());
    }

    boolean endpointChanged(String owner, String before, String after) {
        var previous = db.resolve(owner, before);
        var next = db.resolve(owner, after);
        return !Objects.equals(previous == null ? null : previous.baseUrl(), next == null ? null : next.baseUrl());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config save(String owner, ConfigUpdate change) {
        var directory = lock(owner, change.version());
        var previous = db.resolve(owner, null);
        var name = previous == null ? clip(text(change.model(), 128), MAX_NAME) : previous.name();
        return write(
                owner,
                directory,
                previous,
                new ConnectionRequest(name, change.baseUrl(), change.model(), change.apiKey(), change.version(), null));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config create(String owner, ConnectionRequest change) {
        return write(owner, lock(owner, change.version()), null, change);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config update(String owner, String id, ConnectionRequest change) {
        var directory = lock(owner, change.version());
        return write(owner, directory, require(db.resolve(owner, uuid(id))), change);
    }

    private Config write(String owner, Directory directory, ConnectionRow previous, ConnectionRequest change) {
        String address;
        try {
            address = ModelEndpoint.normalize(change.baseUrl());
        } catch (IllegalArgumentException invalidUrl) {
            throw invalid("请填写公网 HTTPS 模型服务地址，去掉凭据、查询参数和片段。");
        }
        var name = text(change.name(), MAX_NAME).strip();
        if (change.model() == null || !change.model().matches("[!-~]{1,128}")) throw invalid("请检查模型名称。");
        if (previous == null && db.count(owner) >= MAX_PROFILES) throw invalid("每个账号最多保存 32 个模型。");
        var encrypted = credential(owner, address, previous, change);
        String id = previous == null ? store.id() : previous.id();
        var row = new ConnectionRow(id, owner, name, address, change.model(), encrypted);
        String defaultId = directory.defaultConnectionId();
        if (previous == null) {
            if (defaultId == null) {
                cancel(owner, null, true);
                defaultId = id;
            }
            db.insert(row, store.now());
        } else {
            if (!address.equals(previous.baseUrl())) cancel(owner, id, id.equals(defaultId));
            db.update(row);
        }
        advance(owner, directory, defaultId);
        return config(owner);
    }

    private byte[] credential(String owner, String address, ConnectionRow previous, ConnectionRequest change) {
        var key = change.apiKey();
        if (key == null || !key.matches("[!-~]{0,4096}")) throw invalid("请检查 API Key。");
        if (change.reuseFromId() != null) {
            if (previous != null || !key.isEmpty()) throw invalid("仅添加模型且未填写 API Key 时可复制密钥。");
            var source = require(db.resolve(owner, uuid(change.reuseFromId())));
            if (!address.equals(source.baseUrl())) throw invalid("只能复制同一服务地址的 API Key。");
            try {
                key = open(source).apiKey();
            } catch (AgentException unreadable) {
                throw invalid("无法复制此密钥，请填写 API Key。");
            }
        } else if (key.isEmpty()) {
            if (previous == null || !address.equals(previous.baseUrl()) || !available(previous))
                throw invalid("请为此地址填写 API Key。");
            return previous.encryptedKey();
        }
        try {
            return keys.encrypt(owner, address, key);
        } catch (IllegalStateException failed) {
            throw new AgentException(FailureKind.UNAVAILABLE, "AGENT_UNAVAILABLE", "无法保存 API Key，请检查服务端密钥文件。");
        }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config setDefault(String owner, String id, long version) {
        var directory = lock(owner, version);
        validateSelection(owner, id);
        if (!id.equals(directory.defaultConnectionId())) {
            if (endpointChanged(owner, null, id)) cancel(owner, null, true);
            advance(owner, directory, id);
        }
        return config(owner);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void delete(String owner, long version) {
        var directory = lock(owner, version);
        if (directory.defaultConnectionId() != null) remove(owner, directory, directory.defaultConnectionId());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Config delete(String owner, String id, long version) {
        var directory = lock(owner, version);
        remove(owner, directory, uuid(id));
        return config(owner);
    }

    private void remove(String owner, Directory directory, String id) {
        require(db.resolve(owner, id));
        if (db.bound(owner, id)) throw conflict("还有 Bot 固定使用此模型，请先为它们切换模型。");
        var defaultId = directory.defaultConnectionId();
        if (id.equals(defaultId)) {
            if (db.count(owner) > 1) throw conflict("请先选择另一个默认模型。");
            cancel(owner, null, true);
            defaultId = null;
        }
        advance(owner, directory, defaultId);
        if (db.delete(owner, id) != 1) throw conflict("模型连接已变更，请重新核对。");
    }

    private Directory lock(String owner, long version) {
        if (version < 0) throw invalid("连接版本无效。");
        db.lock(owner, store.now());
        var current = db.directory(owner);
        if (current.version() != version) throw conflict("模型连接已变更，请重新核对。");
        return current;
    }

    private void advance(String owner, Directory directory, String defaultId) {
        if (db.advance(owner, defaultId, directory.version(), store.now()) != 1) throw conflict("模型连接已变更，请重新核对。");
    }

    private void cancel(String owner, String pinned, boolean followers) {
        for (var chat : db.activeChats(owner, pinned, followers)) store.cancelAll(owner, chat, "模型连接已变更，原任务已停止。");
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
