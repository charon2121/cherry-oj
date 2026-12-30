package com.cherryoj.server.files;

import com.cherryoj.id.UuidV7;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

record PrivateFiles(FileStore store, FileMapper db, FileExpiry expiry, Clock clock, UuidV7 ids) {
    private static final Duration UNBOUND_TTL = Duration.ofHours(24);

    UUID put(String owner, String purpose, String contentType, byte[] content) throws IOException {
        var object = ids.next();
        String id = object.toString();
        var now = clock.instant();
        var expiresAt = now.plus(UNBOUND_TTL);
        // 先登记回收期限，再写对象。中途断电或写入失败，未完成的对象不可读且可回收。
        db.reserve(
                id,
                owner,
                purpose,
                new FileMapper.Metadata(contentType, content.length, digest(content)),
                now,
                expiresAt);
        expiry.schedule(id, expiresAt);
        store.put(object, content);
        if (db.publish(id, clock.instant()) != 1) throw new IOException("文件发布失败");
        return object;
    }

    Optional<byte[]> get(String owner, String purpose, String contentType, UUID object, int maxBytes, String reference)
            throws IOException {
        var file = db.find(object.toString(), owner, purpose, clock.instant(), reference);
        if (file == null) return Optional.empty();
        if (!contentType.equals(file.contentType()) || file.sizeBytes() <= 0 || file.sizeBytes() > maxBytes)
            throw new IOException("文件元数据无效");
        byte[] content = store.get(object, file.sizeBytes());
        if (!MessageDigest.isEqual(file.sha256(), digest(content))) throw new IOException("文件内容已损坏");
        return Optional.of(content);
    }

    boolean attach(String owner, String purpose, String reference, String id) {
        return db.attach(id, owner, purpose, reference, clock.instant()) == 1;
    }

    boolean detach(String owner, String purpose, String reference, String id) {
        var expiresAt = clock.instant().plus(UNBOUND_TTL);
        if (db.detach(id, owner, purpose, reference, expiresAt) != 1) return false;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                expiry.schedule(id, expiresAt);
            }
        });
        return true;
    }

    private static byte[] digest(byte[] content) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(content);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 不可用", impossible);
        }
    }
}
