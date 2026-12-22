package com.cherryoj.problemservice.security;

import static com.cherryoj.identity.token.ServiceNames.GATEWAY;
import static com.cherryoj.identity.token.ServiceNames.JUDGING;
import static com.cherryoj.identity.token.ServiceNames.PROBLEM;
import static com.cherryoj.identity.token.ServiceNames.SUBMISSION;
import static com.cherryoj.identity.token.testing.TestCallTokens.ADMIN;
import static com.cherryoj.identity.token.testing.TestCallTokens.USER;
import static com.cherryoj.identity.token.testing.TestCallTokens.authorization;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.LimitRequests.SetProblemLimitsRequest;
import com.cherryoj.problemservice.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.LanguageSettingService;
import com.cherryoj.problemservice.application.ProblemCalibrationService;
import com.cherryoj.problemservice.application.ProblemJudgeSnapshotService;
import com.cherryoj.problemservice.application.ProblemPackageService;
import com.cherryoj.problemservice.application.ProblemPublicationService;
import com.cherryoj.problemservice.application.PublicProblemService;
import com.cherryoj.problemservice.application.TestDataService;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.OverrideRemoval;
import com.cherryoj.problemservice.storage.TestDataStore.EditedCase;
import com.cherryoj.problemservice.storage.TestDataStore.OpenFile;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultMatcher;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/** 本服务声明的端点策略在完整的安全链上生效（docs/protocols/service-identity.md §3.3、§4）。 */
@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest(
        properties = {
            "spring.flyway.enabled=false",
            "cherry.problem.test-data.recovery-enabled=false",
            "cherry.problem.test-data.root=${java.io.tmpdir}/cherry-oj-security-testdata"
        })
class EndpointPolicyIntegrationTests {
    private static final String PROBLEM_ID = "019c8e42-7f70-7000-8000-000000000010";

    @MockitoBean
    PublicProblemService publicProblems;

    @MockitoBean
    AdminProblemService adminProblems;

    @MockitoBean
    TestDataService testData;

    @MockitoBean
    ProblemPublicationService publication;

    @MockitoBean
    ProblemCalibrationService calibrations;

    @MockitoBean
    LanguageSettingService languages;

    @MockitoBean
    ProblemJudgeSnapshotService snapshots;

    @MockitoBean
    ProblemPackageService packages;

    private final MockMvc mvc;

    @Autowired
    EndpointPolicyIntegrationTests(WebApplicationContext context) {
        this.mvc = MockMvcBuilders.webAppContextSetup(context)
                .apply(springSecurity())
                .build();
    }

    @Test
    void publicProblemsAreForTheGatewayWithoutAUser() throws Exception {
        expect(get("/internal/public/languages"), GATEWAY, null, status().isOk());
        expect(get("/internal/public/languages"), JUDGING, null, rejected(403, "CALLER_FORBIDDEN"));
        mvc.perform(get("/internal/public/languages")).andExpect(rejected(401, "CALL_UNAUTHENTICATED"));
        expect(get("/internal/public/problems"), GATEWAY, null, status().isOk());
        expect(get("/internal/public/problems/two-sum"), GATEWAY, USER, status().isOk());
        expect(get("/internal/public/problems"), JUDGING, null, rejected(403, "CALLER_FORBIDDEN"));
        mvc.perform(get("/internal/public/problems")).andExpect(rejected(401, "CALL_UNAUTHENTICATED"));
    }

    @Test
    void administrationNeedsAnAdminForwardedByTheGateway() throws Exception {
        for (String path : new String[] {"/internal/admin/problems", "/internal/admin/languages"}) {
            expect(get(path), GATEWAY, ADMIN, status().isOk());
            expect(get(path), GATEWAY, USER, rejected(403, "FORBIDDEN"));
            expect(get(path), GATEWAY, null, rejected(401, "USER_REQUIRED"));
            expect(get(path), SUBMISSION, ADMIN, rejected(403, "CALLER_FORBIDDEN"));
        }
    }

    @Test
    void manualLimitsRequireGatewayAdminAndExplicitPreconditions() throws Exception {
        String path = "/internal/admin/problems/" + PROBLEM_ID + "/limits";
        String digest = "b".repeat(64);
        String body = """
                {"languageId":"cpp","kind":"BASE","cpuNs":1,"memoryBytes":2,"clockNs":null,
                 "testDataDigest":"%s","expectedCalibrationId":null}
                """.formatted(digest);
        expect(put(path), GATEWAY, USER, rejected(403, "FORBIDDEN"));
        expect(put(path), GATEWAY, null, rejected(401, "USER_REQUIRED"));
        expect(put(path), JUDGING, ADMIN, rejected(403, "CALLER_FORBIDDEN"));
        for (String invalid : List.of(
                body.replace(",\"expectedCalibrationId\":null", ""),
                body.replace(",\"clockNs\":null", ""),
                body.replace("BASE", "DERIVED"),
                body.replace("\"BASE\"", "false"),
                body.replace("\"cpuNs\":1", "\"cpuNs\":9223372036854775808"),
                body.replace("\"cpuNs\":1", "\"cpuNs\":null"),
                body.replace("\"clockNs\":null", "\"clockNs\":\"3\""),
                body.replace("\"expectedCalibrationId\":null", "\"expectedCalibrationId\":42"),
                body.replace("\"memoryBytes\":2", "\"memoryBytes\":0"),
                body.replace("\"cpuNs\":1", "\"cpuNs\":1.5"),
                body.replace("}", ",\"maxTestcaseIoBytes\":999}"))) {
            expect(put(path).contentType("application/json").content(invalid), GATEWAY, ADMIN, status().isBadRequest());
        }
        mvc.perform(put(path)
                        .header("Authorization", authorization(GATEWAY, PROBLEM, ADMIN))
                        .contentType("application/json")
                        .content(body))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(calibrations)
                .setLimits(
                        PROBLEM_ID, new SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, digest, null), ADMIN, null);

        String override = body.replace("BASE", "OVERRIDE")
                .replace("\"clockNs\":null", "\"clockNs\":3")
                .replace("\"expectedCalibrationId\":null", "\"expectedCalibrationId\":\"" + PROBLEM_ID + "\"");
        expect(put(path).contentType("application/json").content(override), GATEWAY, ADMIN, status().isNoContent());
        verify(calibrations)
                .setLimits(
                        PROBLEM_ID,
                        new SetProblemLimitsRequest("cpp", "OVERRIDE", 1, 2, 3L, digest, PROBLEM_ID),
                        ADMIN,
                        null);
    }

    @Test
    void revokeOverrideRequiresAdminAndBothPreconditions() throws Exception {
        String id = "019c8e42-7f70-7000-8000-000000000011";
        String digest = "b".repeat(64);
        String base = "/internal/admin/problems/" + PROBLEM_ID + "/calibration/overrides/c?calibrationId=" + id;
        String path = base + "&testDataDigest=" + digest;
        expect(delete(path), GATEWAY, USER, rejected(403, "FORBIDDEN"));
        expect(delete(path), GATEWAY, null, rejected(401, "USER_REQUIRED"));
        expect(delete(path), JUDGING, ADMIN, rejected(403, "CALLER_FORBIDDEN"));
        expect(delete(base), GATEWAY, ADMIN, status().isBadRequest());
        expect(delete(path + "&testDataDigest=" + digest), GATEWAY, ADMIN, status().isBadRequest());
        expect(delete(path), GATEWAY, ADMIN, status().isNoContent());
        verify(calibrations).revokeOverride(new OverrideRemoval(PROBLEM_ID, "c", id, digest), ADMIN, null);
    }

    @Test
    void packageDownloadRequiresAdministratorAndCleansUpPrivateTransferFile() throws Exception {
        String path = "/internal/admin/problems/" + PROBLEM_ID + "/package";
        expect(get(path), GATEWAY, USER, rejected(403, "FORBIDDEN"));
        expect(get(path), GATEWAY, null, rejected(401, "USER_REQUIRED"));
        expect(get(path + "/materials"), JUDGING, null, rejected(403, "CALLER_FORBIDDEN"));
        expect(
                post("/internal/admin/problems/import/preview").contentType("application/json"),
                GATEWAY,
                USER,
                rejected(403, "FORBIDDEN"));
        byte[] bytes = "{\"test\":\"题包\"}".getBytes(StandardCharsets.UTF_8);
        var file = Files.createTempFile("verified-package-", ".json");
        Files.write(file, bytes);
        when(packages.exportPackage(PROBLEM_ID, ADMIN, null))
                .thenReturn(new ProblemPackageService.Exported("sum", file));
        mvc.perform(get(path).header("Authorization", authorization(GATEWAY, PROBLEM, ADMIN)))
                .andExpect(status().isOk())
                .andExpect(content().bytes(bytes))
                .andExpect(header().string("Content-Length", String.valueOf(bytes.length)))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"sum.cherry-problem.json\""));
        org.assertj.core.api.Assertions.assertThat(file).doesNotExist();
    }

    @Test
    void testDataEditingAndRawFilesRequireTheGatewayAdmin() throws Exception {
        String path = "/internal/admin/problems/" + PROBLEM_ID + "/test-data";
        String digest = "f".repeat(64);
        byte[] bytes = "\uFEFF数据\r\n \t\n".getBytes(StandardCharsets.UTF_8);
        when(testData.getFile(PROBLEM_ID, "01.in", digest))
                .thenReturn(new OpenFile(new ByteArrayInputStream(bytes), bytes.length));
        mvc.perform(get(path + "/files/01.in")
                        .param("digest", digest)
                        .header("Authorization", authorization(GATEWAY, PROBLEM, ADMIN)))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/octet-stream"))
                .andExpect(content().bytes(bytes))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Length", String.valueOf(bytes.length)))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"01.in\""));
        expect(get(path + "/files/01.in").param("digest", digest), GATEWAY, USER, rejected(403, "FORBIDDEN"));
        expect(get(path + "/files/01.in").param("digest", digest), JUDGING, null, rejected(403, "CALLER_FORBIDDEN"));

        String payload = """
                {"baseDigest":null,"testcases":[{"name":"01","input":"","output":""}]}
                """;
        expect(patch(path).contentType("application/json").content(payload), GATEWAY, USER, rejected(403, "FORBIDDEN"));
        expect(patch(path).contentType("application/json").content(payload), GATEWAY, ADMIN, status().isOk());
        verify(testData)
                .edit(
                        PROBLEM_ID,
                        new EditTestDataRequest(null, List.of(new EditedCase("01", null, "", ""))),
                        ADMIN.id(),
                        null);
        expect(
                patch(path).contentType("application/json").content(new byte[(2 << 20) + 1]),
                GATEWAY,
                ADMIN,
                rejected(413, "PAYLOAD_TOO_LARGE"));
    }

    @Test
    void privateZipDistinguishesFirstUploadFromMissingOrInvalidBaseline() throws Exception {
        String path = "/internal/admin/problems/" + PROBLEM_ID + "/test-data";
        var file = new MockMultipartFile("file", "cases.zip", "application/zip", new byte[] {1});
        Supplier<AbstractMockHttpServletRequestBuilder<?>> upload =
                () -> multipart(HttpMethod.PUT, path).file(file);
        String digest = "b".repeat(64);
        for (String base : List.of("NONE", digest)) {
            expect(upload.get().header("X-Test-Data-Base", base), GATEWAY, ADMIN, status().isOk());
            verify(testData)
                    .upload(
                            PROBLEM_ID,
                            file,
                            ADMIN.id(),
                            new TestDataService.PrivateBaseline(base.equals("NONE") ? null : base));
        }
        expect(upload.get(), GATEWAY, ADMIN, status().isOk());
        verify(testData).upload(PROBLEM_ID, file, ADMIN.id(), null);
        for (var bad : List.of(
                upload.get().header("X-Test-Data-Base", "none"),
                upload.get().header("X-Test-Data-Base", "A".repeat(64)),
                upload.get().header("X-Test-Data-Base", digest, digest),
                upload.get().header("X-Test-Data-Base", "NONE").header("X-Reuse-Limits", PROBLEM_ID))) {
            expect(bad, GATEWAY, ADMIN, rejected(400, "VALIDATION_FAILED"));
        }
    }

    @Test
    void limitReuseRequiresASinglePairOfWellFormedHeaders() throws Exception {
        String path = "/internal/admin/problems/" + PROBLEM_ID + "/test-data";
        String digest = "b".repeat(64);
        String body = """
                {"baseDigest":"%s","testcases":[{"name":"01","input":"","output":""}]}
                """.formatted(digest);
        Supplier<MockHttpServletRequestBuilder> request =
                () -> patch(path).contentType("application/json").content(body);
        expect(request.get().header("X-Test-Data-Base", digest), GATEWAY, ADMIN, rejected(400, "VALIDATION_FAILED"));
        expect(request.get().header("X-Reuse-Limits", PROBLEM_ID), GATEWAY, ADMIN, rejected(400, "VALIDATION_FAILED"));
        for (String bad : List.of("bad-id", PROBLEM_ID + ",", PROBLEM_ID + "," + PROBLEM_ID, "A".repeat(36))) {
            expect(
                    request.get().header("X-Test-Data-Base", digest).header("X-Reuse-Limits", bad),
                    GATEWAY,
                    ADMIN,
                    rejected(400, "VALIDATION_FAILED"));
        }
        expect(
                request.get().header("X-Test-Data-Base", digest, digest).header("X-Reuse-Limits", PROBLEM_ID),
                GATEWAY,
                ADMIN,
                rejected(400, "VALIDATION_FAILED"));
        String trace = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01";
        expect(
                request.get()
                        .header("X-Test-Data-Base", digest)
                        .header("X-Reuse-Limits", PROBLEM_ID)
                        .header("traceparent", trace),
                GATEWAY,
                ADMIN,
                status().isOk());
        verify(testData)
                .edit(
                        PROBLEM_ID,
                        new EditTestDataRequest(digest, List.of(new EditedCase("01", null, "", ""))),
                        ADMIN.id(),
                        new TestDataService.ReuseLimits(digest, List.of(PROBLEM_ID), ADMIN, trace));
    }

    @Test
    void internalReadsBelongToTheirOneCaller() throws Exception {
        Supplier<MockHttpServletRequestBuilder> snapshot = () -> post("/internal/submission/problem-snapshot")
                .contentType("application/json")
                .content("{\"problemId\":\"" + PROBLEM_ID + "\",\"languageId\":\"cpp\"}");
        expect(snapshot.get(), SUBMISSION, null, status().isOk());
        expect(snapshot.get(), JUDGING, null, rejected(403, "CALLER_FORBIDDEN"));
        expect(snapshot.get(), GATEWAY, ADMIN, rejected(403, "CALLER_FORBIDDEN"));

        String testData = "/internal/judging/problems/" + PROBLEM_ID + "/test-data";
        expect(get(testData), JUDGING, null, status().isOk());
        expect(get(testData).param("testDataDigest", "a".repeat(64)), JUDGING, null, status().isOk());
        verify(this.testData).forJudging(PROBLEM_ID, "a".repeat(64));
        expect(get(testData).param("testDataDigest", "bad"), JUDGING, null, rejected(400, "VALIDATION_FAILED"));
        expect(get(testData), SUBMISSION, null, rejected(403, "CALLER_FORBIDDEN"));
    }

    @Test
    void tokensForAnotherServiceAndUndeclaredEndpointsAreRejected() throws Exception {
        mvc.perform(get("/internal/public/problems").header("Authorization", authorization(GATEWAY, JUDGING, null)))
                .andExpect(rejected(401, "CALL_UNAUTHENTICATED"));
        expect(get("/internal/undeclared"), GATEWAY, ADMIN, rejected(403, "CALLER_FORBIDDEN"));
        // 健康检查不需要调用令牌（测试里没有数据库，状态可能是 503，但不是 401）
        mvc.perform(get("/actuator/health"))
                .andExpect(result -> org.assertj.core.api.Assertions.assertThat(
                                result.getResponse().getStatus())
                        .isIn(200, 503));
    }

    private void expect(
            AbstractMockHttpServletRequestBuilder<?> request, String caller, CallUser user, ResultMatcher result)
            throws Exception {
        mvc.perform(request.header("Authorization", authorization(caller, PROBLEM, user)))
                .andExpect(result);
    }

    private static ResultMatcher rejected(int status, String code) {
        return result -> {
            status().is(status).match(result);
            content().contentTypeCompatibleWith("application/problem+json").match(result);
            jsonPath("$.code").value(code).match(result);
        };
    }
}
