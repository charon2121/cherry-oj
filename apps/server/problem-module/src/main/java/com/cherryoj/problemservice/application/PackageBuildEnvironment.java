package com.cherryoj.problemservice.application;

import com.cherryoj.contract.States;
import com.cherryoj.problemservice.config.AuthoringProperties;
import com.cherryoj.problemservice.domain.Sha256;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.util.HexFormat;
import java.util.TreeSet;
import tools.jackson.databind.JsonNode;

/** 构建结论随本机执行器、节点地址和实际参与构建的语言清单失效。 */
final class PackageBuildEnvironment {
    private PackageBuildEnvironment() {}

    static boolean matches(AuthoringProperties settings, JsonNode frozen) {
        if (!frozen.has("runner")) return true;
        String digest = frozen.path("environmentDigest").stringValue(null);
        return digest != null && digest.equals(fingerprint(settings, frozen.path("runner")));
    }

    static String fingerprint(AuthoringProperties settings, JsonNode runner) {
        if (!settings.buildEnabled()) return null;
        var languages = new TreeSet<String>();
        languages.add("cpp");
        runner.path("languages")
                .forEach(item -> languages.add(item.path("languageId").stringValue("")));
        try {
            var text = new StringBuilder(settings.judgeUrl().toString())
                    .append('\n')
                    .append(fileHash(settings.binary()));
            for (String language : languages) {
                if (!language.matches(States.LANGUAGE_ID_PATTERN)) return null;
                var manifest = settings.toolchainRoot().resolve(language).resolve("manifest.json");
                text.append('\n').append(language).append('=').append(fileHash(manifest));
            }
            return Sha256.hex(text.toString());
        } catch (IOException unavailable) {
            return null;
        }
    }

    private static String fileHash(Path file) throws IOException {
        if (!Files.isRegularFile(file)) throw new IOException("Missing build dependency");
        var hash = Sha256.newDigest();
        try (var stream = new DigestInputStream(Files.newInputStream(file), hash)) {
            if (stream.transferTo(OutputStream.nullOutputStream()) == 0)
                throw new IOException("Empty build dependency");
        }
        return HexFormat.of().formatHex(hash.digest());
    }
}
