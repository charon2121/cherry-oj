package com.cherryoj.server.files;

import java.io.IOException;
import java.nio.channels.Channels;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Set;
import java.util.UUID;

final class LocalFileStore implements FileStore {
    private final Path root;

    LocalFileStore(Path root) {
        if (root.toString().isBlank()) throw new IllegalArgumentException("cherry.files.root 不能为空");
        this.root = root.toAbsolutePath().normalize();
    }

    private Path file(UUID id) throws IOException {
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new IOException("文件存储目录不可用");
        return root.resolve(id.toString());
    }

    @Override
    public void put(UUID id, byte[] content) throws IOException {
        Files.createDirectories(
                root, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
        // 调用方在完整写入后才发布文件引用。中途失败的对象沿用同一编号回收。
        try (var output = Channels.newOutputStream(Files.newByteChannel(
                file(id),
                Set.of(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE),
                PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))))) {
            output.write(content);
        }
    }

    @Override
    public byte[] get(UUID id, int sizeBytes) throws IOException {
        Path path = file(id);
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IOException("文件不可用");
        try (var input = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
            byte[] content = input.readNBytes(sizeBytes + 1);
            if (content.length != sizeBytes) throw new IOException("存储的文件长度不匹配");
            return content;
        }
    }

    @Override
    public void delete(UUID id) throws IOException {
        Files.deleteIfExists(file(id));
    }
}
