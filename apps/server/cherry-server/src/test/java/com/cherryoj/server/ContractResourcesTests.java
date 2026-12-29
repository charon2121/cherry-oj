package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ContractResourcesTests {
    @ParameterizedTest
    @ValueSource(
            strings = {
                "execution-profile.schema.json",
                "languages.json",
                "problem-package.schema.json",
                "runtime-config.schema.json",
                "task-message.schema.json"
            })
    void assembledClasspathContainsOneUnmodifiedCopyOfEachContract(String name) throws IOException {
        var loader = CherryServer.class.getClassLoader();
        var copies = loader.resources("contracts/" + name).toList();
        assertThat(copies).hasSize(1);
        assertThat(loader.getResource(name)).isNull();
        try (var input = copies.getFirst().openStream()) {
            assertThat(input.readAllBytes()).isEqualTo(Files.readAllBytes(Path.of("../../../contracts", name)));
        }
    }
}
