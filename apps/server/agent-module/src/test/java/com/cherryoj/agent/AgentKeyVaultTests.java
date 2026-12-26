package com.cherryoj.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class AgentKeyVaultTests {
    private static final String OWNER = "019c8e42-7f70-7000-8000-000000000002";
    private static final String URL = "https://example.org/v1";
    private static final String KEY = "fixture-secret";

    @TempDir
    Path directory;

    @Test
    void concurrentFirstUseBySeparateInstancesPublishesOnePrivateKey() throws Exception {
        Path file = directory.resolve("private/agent.key");
        var barrier = new CyclicBarrier(8);
        var writes = new ArrayList<Future<byte[]>>();
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < barrier.getParties(); i++) {
                writes.add(workers.submit(() -> {
                    var vault = new AgentKeyVault(file);
                    barrier.await(10, TimeUnit.SECONDS);
                    return vault.encrypt(OWNER, URL, KEY);
                }));
            }
            var restarted = new AgentKeyVault(file);
            for (var write : writes) {
                assertEquals(KEY, restarted.decrypt(OWNER, URL, write.get(10, TimeUnit.SECONDS)));
            }
            assertFalse(Arrays.equals(writes.getFirst().get(), writes.getLast().get()));
        }
        assertEquals(32, Files.size(file));
        assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(file)));
        try (var files = Files.list(file.getParent())) {
            assertEquals(1, files.count());
        }
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("r--------"));
        var vault = new AgentKeyVault(file);
        String maximum = "x".repeat(4096);
        byte[] ciphertext = vault.encrypt(OWNER, URL, maximum);
        assertEquals(4125, ciphertext.length);
        assertEquals(maximum, vault.decrypt(OWNER, URL, ciphertext));
    }

    @Test
    void ciphertextIsBoundToOwnerAndEndpointAndTamperingIsRejected() {
        var vault = new AgentKeyVault(directory.resolve("agent.key"));
        byte[] ciphertext = vault.encrypt(OWNER, URL, KEY);
        assertThrows(IllegalStateException.class, () -> vault.decrypt("other", URL, ciphertext));
        assertThrows(IllegalStateException.class, () -> vault.decrypt(OWNER, URL + "/new", ciphertext));
        assertThrows(IllegalStateException.class, () -> vault.decrypt(OWNER, URL, new byte[0]));
        for (int index : new int[] {0, 1, ciphertext.length - 1}) {
            byte[] modified = ciphertext.clone();
            modified[index] ^= 1;
            var error = assertThrows(IllegalStateException.class, () -> vault.decrypt(OWNER, URL, modified));
            assertFalse(error.toString().contains(KEY));
        }
    }

    @Test
    void missingKeyOnReadAndCorruptKeyOnWriteAreNeverReplaced() throws IOException {
        Path file = directory.resolve("agent.key");
        var vault = new AgentKeyVault(file);
        assertFalse(Files.exists(file));
        byte[] ciphertext = vault.encrypt(OWNER, URL, KEY);
        Files.delete(file);
        assertThrows(IllegalStateException.class, () -> vault.decrypt(OWNER, URL, ciphertext));
        assertFalse(Files.exists(file));
        Files.writeString(file, "invalid");
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        assertThrows(IllegalStateException.class, () -> vault.encrypt(OWNER, URL, KEY));
        assertEquals("invalid", Files.readString(file));
    }

    @Test
    void symlinkAndOverlyPermissiveKeyFileAreRefused() throws IOException {
        Path file = directory.resolve("agent.key");
        var vault = new AgentKeyVault(file);
        byte[] ciphertext = vault.encrypt(OWNER, URL, KEY);
        Path link = Files.createSymbolicLink(directory.resolve("link"), file);
        var linked = new AgentKeyVault(link);
        assertThrows(IllegalStateException.class, () -> linked.encrypt(OWNER, URL, KEY));
        assertThrows(IllegalStateException.class, () -> linked.decrypt(OWNER, URL, ciphertext));
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-r-----"));
        assertThrows(IllegalStateException.class, () -> vault.encrypt(OWNER, URL, KEY));
        assertThrows(IllegalStateException.class, () -> vault.decrypt(OWNER, URL, ciphertext));
    }
}
