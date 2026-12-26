package com.cherryoj.agent;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.attribute.PosixFilePermission.*;
import static java.nio.file.attribute.PosixFilePermissions.asFileAttribute;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFileAttributes;
import java.nio.file.attribute.PosixFilePermission;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** 主密钥与数据库分开保存。每份密文只可用于原管理员和原模型地址。 */
public final class AgentKeyVault {
    private static final int KEY_BYTES = 32;
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BYTES = 16;
    private static final byte FORMAT = 1;
    private static final int HEADER_BYTES = 1 + NONCE_BYTES;
    private static final Set<PosixFilePermission> PRIVATE = Set.of(OWNER_READ, OWNER_WRITE);

    private final Path file;
    private final SecureRandom random = new SecureRandom();

    public AgentKeyVault(Path file) {
        if (file.toString().isBlank() || file.toAbsolutePath().normalize().getFileName() == null) {
            throw new IllegalArgumentException("请指定助手主密钥文件");
        }
        this.file = file.toAbsolutePath().normalize();
    }

    byte[] encrypt(String ownerId, String baseUrl, String apiKey) {
        byte[] nonce = new byte[NONCE_BYTES];
        random.nextBytes(nonce);
        byte[] input = apiKey.getBytes(UTF_8);
        try {
            Cipher cipher = cipher(Cipher.ENCRYPT_MODE, ownerId, baseUrl, nonce);
            byte[] result = new byte[HEADER_BYTES + cipher.getOutputSize(input.length)];
            ByteBuffer.wrap(result).put(FORMAT).put(nonce);
            cipher.doFinal(input, 0, input.length, result, HEADER_BYTES);
            return result;
        } catch (GeneralSecurityException | IOException | UnsupportedOperationException error) {
            throw new IllegalStateException("无法保存助手密钥，请核对主密钥文件及其权限", error);
        } finally {
            Arrays.fill(input, (byte) 0);
        }
    }

    String decrypt(String ownerId, String baseUrl, byte[] ciphertext) {
        if (ciphertext == null || ciphertext.length <= HEADER_BYTES + TAG_BYTES || ciphertext[0] != FORMAT) {
            throw new IllegalStateException("助手密钥格式无效");
        }
        byte[] nonce = Arrays.copyOfRange(ciphertext, 1, HEADER_BYTES);
        try {
            Cipher cipher = cipher(Cipher.DECRYPT_MODE, ownerId, baseUrl, nonce);
            byte[] key = cipher.doFinal(ciphertext, HEADER_BYTES, ciphertext.length - HEADER_BYTES);
            try {
                return new String(key, UTF_8);
            } finally {
                Arrays.fill(key, (byte) 0);
            }
        } catch (GeneralSecurityException | IOException | UnsupportedOperationException error) {
            throw new IllegalStateException("无法读取助手密钥，请核对主密钥文件及其权限", error);
        }
    }

    private Cipher cipher(int mode, String ownerId, String baseUrl, byte[] nonce)
            throws IOException, GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, masterKey(mode == Cipher.ENCRYPT_MODE), new GCMParameterSpec(TAG_BYTES * 8, nonce));
        cipher.updateAAD((ownerId + "\n" + baseUrl).getBytes(UTF_8));
        return cipher;
    }

    private SecretKeySpec masterKey(boolean create) throws IOException {
        Path directory = file.getParent();
        if (create) Files.createDirectories(directory, asFileAttribute(Set.of(OWNER_READ, OWNER_WRITE, OWNER_EXECUTE)));
        var parent = Files.readAttributes(directory, PosixFileAttributes.class, NOFOLLOW_LINKS);
        if (!parent.isDirectory()
                || parent.permissions().contains(GROUP_WRITE)
                || parent.permissions().contains(OTHERS_WRITE)) {
            throw new IOException("助手主密钥目录不安全");
        }
        if (create && Files.notExists(file, NOFOLLOW_LINKS)) createKey(directory);
        var attributes = Files.readAttributes(file, PosixFileAttributes.class, NOFOLLOW_LINKS);
        if (!attributes.isRegularFile()
                || !attributes.permissions().contains(OWNER_READ)
                || !PRIVATE.containsAll(attributes.permissions())
                || attributes.size() != KEY_BYTES) {
            throw new IOException("助手主密钥文件类型、权限或长度不正确");
        }
        try (var input = Files.newInputStream(file, NOFOLLOW_LINKS)) {
            byte[] bytes = input.readNBytes(KEY_BYTES + 1);
            try {
                if (bytes.length != KEY_BYTES) throw new IOException("助手主密钥长度变化");
                return new SecretKeySpec(bytes, "AES");
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }
    }

    private void createKey(Path directory) throws IOException {
        Path temp = Files.createTempFile(directory, ".agent-", ".tmp", asFileAttribute(PRIVATE));
        byte[] bytes = new byte[KEY_BYTES];
        try {
            random.nextBytes(bytes);
            Files.write(temp, bytes, StandardOpenOption.WRITE, StandardOpenOption.SYNC);
            // 完整写入后才发布。并发首用时只有一个文件能占用正式名称，所有实例再读取同一份主密钥。
            try {
                Files.createLink(file, temp);
            } catch (FileAlreadyExistsException race) {
                return;
            }
            try (FileChannel channel = FileChannel.open(directory)) {
                channel.force(true);
            }
        } finally {
            Arrays.fill(bytes, (byte) 0);
            Files.deleteIfExists(temp);
        }
    }
}
