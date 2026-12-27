package com.cherryoj.server.files;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIOException;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LocalFileStoreTests {
    @TempDir
    Path home;

    @Test
    void privateObjectsSurviveRestartAndCannotBeOverwritten() throws IOException {
        var root = home.resolve("files");
        var id = UUID.randomUUID();
        byte[] content = {1, 2, 3};
        new LocalFileStore(root).put(id, content);
        var store = new LocalFileStore(root);
        assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(root)))
                .isEqualTo("rwx------");
        assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve(id.toString()))))
                .isEqualTo("rw-------");
        assertThatIOException().isThrownBy(() -> store.put(id, new byte[1]));
        assertThatIOException().isThrownBy(() -> store.get(id, 1));
        assertThatIOException().isThrownBy(() -> store.get(id, 4));
        assertThat(store.get(id, content.length)).isEqualTo(content);
        store.delete(id);
        store.delete(id);
        assertThatIOException().isThrownBy(() -> store.get(id, content.length));
    }

    @Test
    void noSymbolicLinksOrImplicitWorkingDirectory() throws IOException {
        assertThatIllegalArgumentException().isThrownBy(() -> new LocalFileStore(Path.of("")));
        var id = UUID.randomUUID();
        var target = Files.write(home.resolve("private"), new byte[] {1});
        var root = Files.createDirectory(home.resolve("files"));
        var store = new LocalFileStore(root);
        Files.createSymbolicLink(root.resolve(id.toString()), target);
        assertThatIOException().isThrownBy(() -> store.get(id, 1));
        assertThatIOException().isThrownBy(() -> store.put(id, new byte[1]));
        store.delete(id);
        assertThat(Files.readAllBytes(target)).containsExactly(1);
        var linked = new LocalFileStore(Files.createSymbolicLink(home.resolve("linked"), root));
        assertThatIOException().isThrownBy(() -> linked.put(id, new byte[1]));
        assertThatIOException().isThrownBy(() -> linked.delete(id));
    }
}
