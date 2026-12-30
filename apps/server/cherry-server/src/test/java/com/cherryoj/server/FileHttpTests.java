package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.server.files.FileExpiry;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;

@TestPropertySource(properties = "cherry.browser.login-rate-limit-per-minute=30")
class FileHttpTests extends BrowserHttpTest {
    private static final String FILES = "/api/admin/files/";
    private static final String BOTS = "/api/admin/agent/bots";
    private Browser admin;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    FileExpiry expiry;

    @BeforeEach
    void signIn() throws Exception {
        admin = administrator();
        admin.expected = admin.id;
    }

    @Test
    void uploadsOnlyACroppedPngWithValidCsrfAndCurrentAccount() throws Exception {
        byte[] valid = image(512);
        admin.expected = null;
        upload(admin, valid, 400);
        admin.expected = UUID.randomUUID().toString();
        upload(admin, valid, 409);
        admin.expected = admin.id;
        var token = admin.token;
        admin.token = null;
        upload(admin, valid, 403);
        admin.token = token;
        admin.post(FILES + "avatars", Map.of("file", "image.png"), 415);
        upload(admin, new byte[0], 400);
        upload(admin, new byte[(2 << 20) + 1], 413);
        upload(admin, "<svg/>".getBytes(java.nio.charset.StandardCharsets.UTF_8), 422);
        upload(admin, image(513), 422);
        upload(admin, Arrays.copyOf(valid, valid.length - 1), 422);
        valid[valid.length - 1] ^= 1;
        upload(admin, valid, 422);
        admin.get(FILES + "invalid-id", 400);
    }

    @Test
    void originalBytesStayPrivateEvenForAnotherAdministrator() throws Exception {
        String id = upload(admin, image(512), 200);
        var file = storage.resolve("files").resolve(id);
        var request = HttpRequest.newBuilder(uri(FILES + id))
                .header("Cookie", admin.cookie)
                .header("X-Expected-User-Id", admin.id)
                .GET()
                .build();
        var response = CLIENT.send(request, HttpResponse.BodyHandlers.ofByteArray());
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Content-Type")).hasValue("image/png");
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().firstValue("X-Request-Id")).isPresent();
        assertThat(response.headers().firstValueAsLong("Content-Length")).hasValue(response.body().length);
        assertThat(response.body()).isEqualTo(Files.readAllBytes(file));
        assertThat(ImageIO.read(new ByteArrayInputStream(response.body())).getRGB(0, 0))
                .isEqualTo(0x80aa5511);
        new Browser().get(FILES + id, 401);
        admin.expected = null;
        admin.get(FILES + id, 400);
        admin.expected = UUID.randomUUID().toString();
        admin.get(FILES + id, 409);
        admin.expected = admin.id;
        for (String role : List.of("ADMIN", "USER")) {
            String name = "other-" + role.toLowerCase(Locale.ROOT);
            jdbc.update("""
                INSERT INTO user_account(id,username,username_normalized,password_hash,role,status,password_change_required,created_at,updated_at)
                SELECT UUID_TO_BIN(UUID()),?,?,password_hash,?,'ACTIVE',FALSE,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)
                FROM user_account WHERE username='owner'
                """, name, name, role);
            var other = new Browser();
            other.csrf();
            other.login(name, PASSWORD);
            other.expected = other.id;
            int code = role.equals("USER") ? 403 : 404;
            other.get(FILES + id, code);
            other.post(BOTS, bot(id), code);
            if (role.equals("USER")) upload(other, image(512), 403);
        }
        byte[] corrupted = response.body();
        corrupted[0] ^= 1;
        Files.write(file, corrupted);
        admin.get(FILES + id, 503);
    }

    @Test
    void rollbackPreservesReferenceAndRestartReclaimsOnlyExpiredUploads() throws Exception {
        String first = upload(admin, image(512), 200);
        String second = upload(admin, image(512), 200);
        var bot = admin.post(BOTS, bot(first), 200).required("data");
        var id = bot.required("id").asString();
        assertThat(bot.required("avatarFileId").asString()).isEqualTo(first);
        assertThat(reference(first)).isEqualTo(id);
        admin.post(BOTS, bot(first), 404);
        var change = bot(UUID.randomUUID().toString());
        change.put("version", bot.required("version").asLong());
        admin.request("PUT", BOTS + "/" + id, change, 404);
        assertThat(reference(first)).isEqualTo(id);
        change.put("avatarFileId", second);
        admin.request("PUT", BOTS + "/" + id, change, 200);
        assertThat(reference(second)).isEqualTo(id);
        assertThat(reference(first)).isNull();
        var deadline =
                jdbc.queryForObject("SELECT expires_at FROM stored_file WHERE id=?", java.sql.Timestamp.class, first);
        assertThat(deadline.toInstant())
                .isCloseTo(
                        Instant.now().plus(Duration.ofHours(24)),
                        org.assertj.core.api.Assertions.within(10, java.time.temporal.ChronoUnit.SECONDS));
        jdbc.update("UPDATE stored_file SET expires_at=? WHERE id=?", java.sql.Timestamp.from(Instant.EPOCH), first);
        admin.get(FILES + first, 404);
        admin.post(BOTS, bot(first), 404);
        expiry.run(null);
        await().atMost(Duration.ofSeconds(5))
                .untilAsserted(() -> assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM stored_file WHERE id=?", Integer.class, first))
                        .isZero());
        assertThat(storage.resolve("files").resolve(first)).doesNotExist();
        assertThat(storage.resolve("files").resolve(second)).exists();
        assertThat(reference(second)).isEqualTo(id);
    }

    @Test
    void copiedAvatarsHaveIndependentBindingsAndSurviveDeletionOfTheSource() throws Exception {
        String first = upload(admin, image(512), 200);
        var source = admin.post(BOTS, bot(first), 200).required("data");
        String id = source.required("id").asString();
        var copy = admin.post(BOTS + "/" + id + "/copy", Map.of("version", 0, "name", "副本"), 200)
                .required("data");
        String second = copy.required("avatarFileId").asString();
        assertThat(second).isNotEqualTo(first);
        assertThat(reference(first)).isEqualTo(id);
        assertThat(reference(second)).isEqualTo(copy.required("id").asString());
        var files = storage.resolve("files");
        assertThat(Files.readAllBytes(files.resolve(second))).isEqualTo(Files.readAllBytes(files.resolve(first)));

        var conversation = "/api/admin/agent/conversations/"
                + source.required("conversationId").asString();
        long revision =
                admin.get(conversation, 200).at("/data/conversation/revision").asLong();
        admin.request("DELETE", BOTS + "/" + id + "?version=0&revision=" + revision, null, 204);
        assertThat(reference(first)).isNull();
        assertThat(reference(second)).isEqualTo(copy.required("id").asString());
        assertThat(jdbc.queryForObject(
                        "SELECT expires_at IS NOT NULL FROM stored_file WHERE id=?", Boolean.class, first))
                .isTrue();
        assertThat(files.resolve(second)).exists();
    }

    @Test
    void staleCopyIsRejectedBeforeFileIoAndBrokenAvatarsDoNotCreatePartialBots() throws Exception {
        String file = upload(admin, image(512), 200);
        String id = admin.post(BOTS, bot(file), 200).at("/data/id").asString();
        var bytes = storage.resolve("files").resolve(file);
        byte[] damaged = Files.readAllBytes(bytes);
        damaged[0] ^= 1;
        Files.write(bytes, damaged);
        String path = BOTS + "/" + id + "/copy";
        admin.post(path, Map.of("version", 1, "name", "失效副本"), 409);
        admin.post(path, Map.of("version", 0, "name", "损坏副本"), 503);
        assertThat(reference(file)).isEqualTo(id);
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM agent_bot WHERE owner_id=? AND name IN ('失效副本','损坏副本')",
                        Integer.class,
                        admin.id))
                .isZero();
    }

    private String reference(String id) {
        return jdbc.queryForObject("SELECT reference_id FROM stored_file WHERE id=?", String.class, id);
    }

    private Map<String, Object> bot(String file) {
        return new HashMap<>(Map.of(
                "name",
                "头像测试",
                "avatar",
                "FOX",
                "avatarFileId",
                file,
                "instructions",
                "",
                "tools",
                List.of(),
                "memoryEnabled",
                false,
                "maxSteps",
                4,
                "tokenBudget",
                8192));
    }

    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }

    private String upload(Browser browser, byte[] png, int status) throws Exception {
        var request = HttpRequest.newBuilder(uri(FILES + "avatars"))
                .header("Content-Type", "image/png")
                .header("Cookie", browser.cookie)
                .timeout(Duration.ofSeconds(10))
                .POST(HttpRequest.BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(png)));
        if (browser.expected != null) request.header("X-Expected-User-Id", browser.expected);
        if (browser.token != null) request.header("X-CSRF-Token", browser.token);
        var response = CLIENT.send(request.build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        var json = JSON.readTree(response.body());
        assertThat(response.headers().firstValue("X-Request-Id"))
                .hasValue(json.at("/meta/requestId").asString());
        if (status != 200) {
            assertThat(response.headers().firstValue("Content-Type").orElseThrow())
                    .startsWith("application/problem+json");
            return null;
        }
        assertThat(json.required("data").size()).isOne();
        return UUID.fromString(json.at("/data/id").asString()).toString();
    }

    private byte[] image(int size) throws Exception {
        var image = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0, 0, 0x80aa5511);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        return bytes.toByteArray();
    }
}
