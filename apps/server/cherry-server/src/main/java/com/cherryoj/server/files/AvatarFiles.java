package com.cherryoj.server.files;

import com.cherryoj.agent.AgentAvatars;
import com.cherryoj.agent.AgentException;
import com.cherryoj.error.FailureKind;
import java.io.IOException;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.transaction.support.TransactionSynchronizationManager;

public final class AvatarFiles implements AgentAvatars {
    public static final int MAX_BYTES = 2 << 20;
    private static final String PURPOSE = "BOT_AVATAR";
    private static final String TYPE = "image/png";
    private final PrivateFiles files;

    AvatarFiles(PrivateFiles files) {
        this.files = files;
    }

    public UUID upload(String owner, byte[] source) throws IOException {
        if (source.length > MAX_BYTES) throw new IllegalArgumentException("头像超过大小限制");
        return files.put(owner, PURPOSE, TYPE, PngImages.square(source, 512));
    }

    public Optional<byte[]> get(String owner, UUID id) throws IOException {
        return files.get(owner, PURPOSE, TYPE, id, MAX_BYTES, null);
    }

    @Override
    public String copy(String owner, String sourceBotId, String fileId) {
        // 和普通上传一样，先独立登记回收期限。若绑定或创建 Bot 回滚，磁盘文件仍会被回收。
        try {
            byte[] image = files.get(owner, PURPOSE, TYPE, UUID.fromString(fileId), MAX_BYTES, sourceBotId)
                    .orElseThrow(() -> AgentException.conflict("原头像已变化，请重新核对。"));
            return files.put(owner, PURPOSE, TYPE, image).toString();
        } catch (IOException error) {
            var failure = new AgentException(FailureKind.UNAVAILABLE, "SERVICE_UNAVAILABLE", "暂时无法复制头像，请稍后重试。");
            failure.initCause(error);
            throw failure;
        }
    }

    @Override
    public void replace(String owner, String botId, String previousFileId, String fileId) {
        if (Objects.equals(previousFileId, fileId)) return;
        if (!TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("头像引用必须在 Bot 事务中切换");
        if (previousFileId != null && !files.detach(owner, PURPOSE, botId, previousFileId))
            throw AgentException.missing();
        if (fileId != null && !files.attach(owner, PURPOSE, botId, fileId)) throw AgentException.missing();
    }
}
