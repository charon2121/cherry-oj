package com.cherryoj.judgingservice.security;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.identity.token.CallUser;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.identity.token.testing.TestCallTokens;
import com.cherryoj.judgingservice.api.JudgingDtos.AdminLanguageReadiness;
import com.cherryoj.judgingservice.api.JudgingDtos.AdminReadinessBatch;
import com.cherryoj.judgingservice.api.JudgingDtos.CalibrationRequest;
import com.cherryoj.judgingservice.api.JudgingDtos.OverrideRemoval;
import com.cherryoj.judgingservice.api.JudgingDtos.PrepareLimitsRequest;
import com.cherryoj.judgingservice.api.JudgingDtos.ProblemReadinessRequest;
import com.cherryoj.judgingservice.api.JudgingDtos.Readiness;
import com.cherryoj.judgingservice.api.JudgingDtos.ReadinessCheck;
import com.cherryoj.judgingservice.api.JudgingDtos.SetProblemLimitsRequest;
import com.cherryoj.judgingservice.application.CalibrationService;
import com.cherryoj.judgingservice.application.ExecutionProfileService;
import com.cherryoj.judgingservice.application.ExecutionProfileService.Purpose;
import com.cherryoj.judgingservice.application.ExecutionProfileService.Reason;
import com.cherryoj.judgingservice.application.ExecutionProfileService.Rejected;
import com.cherryoj.judgingservice.application.JudgingReadinessService;
import com.cherryoj.judgingservice.formal.JudgeInputClient;
import com.cherryoj.judgingservice.limits.ResolvedLanguageLimits;
import java.time.LocalDateTime;
import java.util.List;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest(
        properties = {
            "spring.flyway.enabled=false",
            "spring.datasource.url=jdbc:mysql://127.0.0.1:1/not-used",
            "spring.datasource.username=none"
        })
class AdminJudgingSecurityIntegrationTests {

    private final MockMvc mvc;

    @MockitoBean
    JudgingReadinessService service;

    @MockitoBean
    JudgeInputClient inputs;

    @MockitoBean
    CalibrationService calibrations;

    @MockitoBean
    com.cherryoj.judgingservice.application.JudgeNodeRegistry nodes;

    @MockitoBean
    ExecutionProfileService executionProfiles;

    @Autowired
    AdminJudgingSecurityIntegrationTests(WebApplicationContext context) {
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .apply(springSecurity())
                .build();
    }

    private void rejectsInvalidCounts(String body, Supplier<MockHttpServletRequestBuilder> route) throws Exception {
        for (String invalid : List.of("", "null", "0", "1001", "1.5", "\"2\"", "4294967297")) {
            String count = invalid.isEmpty() ? "" : "\"testcaseCount\":" + invalid + ",";
            mvc.perform(route.get()
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body.replace("\"testcaseCount\":2,", count)))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test
    void preparationRequiresAdminAndOnlyAcceptsExplicitDistinctLists() throws Exception {
        String problem = "019c8e42-7f70-7000-8000-000000000010";
        String group = "019c8e42-7f70-7000-8000-000000000011";
        String path = "/internal/admin/limits/prepare";
        String body = """
            {"problemId":"%s","limitSetId":"%s","baseDigest":"%s","testDataDigest":"%s",
             "testcaseCount":2,"maxTestcaseIoBytes":0,"languageIds":["cpp","c"],"calibrationIds":["%s"]}
            """.formatted(problem, group, "a".repeat(64), "b".repeat(64), problem);
        String admin = problemService(TestCallTokens.ADMIN);
        mvc.perform(post(path).header("Authorization", problemService(null))).andExpect(status().isUnauthorized());
        mvc.perform(post(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(post(path).header("Authorization", problemService(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        for (String invalid : List.of(
                body.replace("\"cpp\"", "\"c\""),
                body.replace("\"cpp\"", "\"C\""),
                body.replace("\"maxTestcaseIoBytes\":0,", ""),
                body.replace("\"calibrationIds\":[", "\"calibrationIds\":[\"" + problem + "\","),
                body.replace("}", ",\"unknown\":null}"))) {
            mvc.perform(post(path)
                            .contentType(MediaType.APPLICATION_JSON)
                            .header("Authorization", admin)
                            .content(invalid))
                    .andExpect(status().isBadRequest());
        }
        rejectsInvalidCounts(body, () -> post(path).header("Authorization", admin));
        verifyNoInteractions(calibrations);
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", admin)
                        .content(body))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(calibrations)
                .prepareLimits(
                        new PrepareLimitsRequest(
                                problem,
                                group,
                                null,
                                "a".repeat(64),
                                "b".repeat(64),
                                2,
                                0,
                                List.of("cpp", "c"),
                                List.of(problem)),
                        TestCallTokens.ADMIN.id(),
                        null);
    }

    @Test
    void testDataUsageIsRestrictedToProblemServiceWithoutDelegation() throws Exception {
        String problem = "019c8e42-7f70-7000-8000-000000000010";
        String digest = "b".repeat(64);
        String path = "/internal/judging/test-data-in-use?problemId=" + problem + "&testDataDigest=" + digest;
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).header("Authorization", gateway(null))).andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(get(path + "&testDataDigest=" + digest).header("Authorization", problemService(null)))
                .andExpect(status().isBadRequest());
        mvc.perform(get(path + "0").header("Authorization", problemService(null)))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(inputs);
        when(inputs.testDataInUse(problem, digest, null)).thenReturn(true);
        mvc.perform(get(path).header("Authorization", problemService(null)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.inUse").value(true));
    }

    private static AdminReadinessBatch batch() {
        var profile = new ResolvedLanguageLimits(
                "019c8e42-7f70-7000-8000-000000000012",
                1L,
                2L,
                null,
                "BASE",
                null,
                LocalDateTime.of(2026, 10, 2, 1, 2, 3));
        return new AdminReadinessBatch(List.of(
                new AdminLanguageReadiness("cpp", new Readiness(true, checks(true), profile)),
                new AdminLanguageReadiness("c", new Readiness(false, checks(false), null))));
    }

    private static List<ReadinessCheck> checks(boolean withinBudget) {
        return List.of(
                new ReadinessCheck(ReadinessCode.ONLINE_JUDGE_NODE, true, "在线"),
                new ReadinessCheck(ReadinessCode.LANGUAGE, true, "支持"),
                new ReadinessCheck(ReadinessCode.CALIBRATION, true, "已设置"),
                new ReadinessCheck(ReadinessCode.LIMIT_MODEL, true, "有效"),
                new ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, withinBudget, withinBudget ? "可执行" : "超过上限"));
    }

    @Test
    void batchReadinessRequiresTheAdminOfProblemServiceAndReturnsFullProfilesInOrder() throws Exception {
        String path = "/internal/admin/readiness/batch";
        String problem = "019c8e42-7f70-7000-8000-000000000010";
        String group = "019c8e42-7f70-7000-8000-000000000011";
        String digest = "0".repeat(64);
        String body = """
            {"problemId":"%s","testDataDigest":"%s","testcaseCount":2,"maxTestcaseIoBytes":0,"languageIds":["cpp","c"]}
            """.formatted(problem, digest);
        String admin = problemService(TestCallTokens.ADMIN);
        mvc.perform(post(path)).andExpect(status().isUnauthorized());
        mvc.perform(post(path).header("Authorization", problemService(null))).andExpect(status().isUnauthorized());
        for (String denied : List.of(problemService(TestCallTokens.USER), gateway(TestCallTokens.ADMIN))) {
            mvc.perform(post(path).header("Authorization", denied)).andExpect(status().isForbidden());
        }
        for (String invalid : List.of(
                body.replace("\"cpp\",\"c\"", ""),
                body.replace("\"cpp\"", "\"c\""),
                body.replace("\"cpp\"", "\"C++\""),
                body.replace(
                        "\"cpp\"",
                        String.join(
                                ",",
                                IntStream.range(0, 32)
                                        .mapToObj(i -> "\"lang-" + i + "\"")
                                        .toList())),
                body.replace(":0,", ":-1,"),
                body.replace(":0,", ":0.5,"),
                body.replace(":0,", ":0,\"unknown\":1,"))) {
            mvc.perform(post(path)
                            .header("Authorization", admin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(invalid))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post(path)
                        .queryParam("limitSetId", "invalid")
                        .header("Authorization", admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest());
        rejectsInvalidCounts(body, () -> post(path).header("Authorization", admin));
        verifyNoInteractions(service);
        var request = new ProblemReadinessRequest(problem, digest, 2, 0L, List.of("cpp", "c"));
        when(service.readinessBatch(request, group)).thenReturn(batch());
        mvc.perform(post(path)
                        .queryParam("limitSetId", group)
                        .header("Authorization", admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.languages[0].languageId").value("cpp"))
                .andExpect(jsonPath("$.languages[0].readiness.executionProfile.calibratedAt")
                        .value("2026-10-02T01:02:03"))
                .andExpect(jsonPath("$.languages[1].readiness.ready").value(false))
                .andExpect(jsonPath("$.languages[1].readiness.checks[4].code").value("EXECUTION_BUDGET"))
                .andExpect(jsonPath("$.languages[1].readiness.checks[4].passed").value(false));
    }

    @Test
    void publicLanguageReadinessAcceptsOnlyProblemServiceAndNeedsNoUser() throws Exception {
        when(service.readinessBatch(any(), isNull())).thenReturn(batch());
        String body = "{\"problemId\":\"019c8e42-7f70-7000-8000-000000000010\",\"testDataDigest\":\"" + "0".repeat(64)
                + "\",\"testcaseCount\":2,\"maxTestcaseIoBytes\":0,\"languageIds\":[\"cpp\",\"c\"]}";
        String caller = problemService(null);
        rejectsInvalidCounts(body, () -> post("/internal/problems/readiness").header("Authorization", caller));
        verifyNoInteractions(service);
        mvc.perform(post("/internal/problems/readiness")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/internal/problems/readiness")
                        .header("Authorization", gateway(TestCallTokens.ADMIN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden());
        mvc.perform(post("/internal/problems/readiness")
                        .header("Authorization", problemService(null))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.languages[1].languageId").value("c"))
                .andExpect(jsonPath("$.languages[0].ready").value(true))
                .andExpect(jsonPath("$.languages[1].checks[4].code").value("EXECUTION_BUDGET"))
                .andExpect(jsonPath("$.languages[1].checks[4].passed").value(false))
                .andExpect(jsonPath("$..executionProfile").isEmpty());
        mvc.perform(post("/internal/problems/readiness")
                        .header("Authorization", problemService(null))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace("\"cpp\",\"c\"", "\"c\",\"c\"")))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/internal/problems/readiness")
                        .header("Authorization", problemService(null))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace("\"maxTestcaseIoBytes\":0,", "")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void readinessRejectsAnonymousAndUserButAllowsAdminWithoutCaching() throws Exception {
        String path = "/internal/admin/readiness?problemId=019c8e42-7f70-7000-8000-000000000010"
                + "&languageId=cpp&testDataDigest=" + "0".repeat(64) + "&maxTestcaseIoBytes=0";
        String admin = problemService(TestCallTokens.ADMIN);
        for (String suffix : List.of("", "=0", "=1001", "=1.5", "=0x2", "=2&testcaseCount=3")) {
            String uri = suffix.isEmpty() ? path : path + "&testcaseCount" + suffix;
            mvc.perform(get(uri).header("Authorization", admin)).andExpect(status().isBadRequest());
        }
        verifyNoInteractions(service);

        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization", problemService(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        for (int count : List.of(1, 1000)) {
            when(service.readiness(anyString(), anyString(), anyString(), eq(count), eq(0L), isNull()))
                    .thenReturn(new Readiness(false, checks(false), null));
            mvc.perform(get(path + "&testcaseCount=" + count).header("Authorization", admin))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.checks[4].code").value("EXECUTION_BUDGET"));
        }
    }

    @Test
    void onlyProblemServiceForAnAdminMayRevokeAnExactOverride() throws Exception {
        String problemId = "019c8e42-7f70-7000-8000-000000000010";
        String calibrationId = "019c8e42-7f70-7000-8000-000000000014";
        String base =
                "/internal/admin/calibrations/overrides/c?problemId=" + problemId + "&calibrationId=" + calibrationId;
        String digest = "a".repeat(64);
        String path = base + "&testDataDigest=" + digest;
        mvc.perform(delete(path)).andExpect(status().isUnauthorized());
        mvc.perform(delete(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(delete(path).header("Authorization", problemService(null))).andExpect(status().isUnauthorized());
        mvc.perform(delete(path).header("Authorization", problemService(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        for (String invalid : List.of(base, base + "&testDataDigest=x", path + "&calibrationId=" + calibrationId)) {
            mvc.perform(delete(invalid).header("Authorization", problemService(TestCallTokens.ADMIN)))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(calibrations);
        mvc.perform(delete(path).header("Authorization", problemService(TestCallTokens.ADMIN)))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(calibrations)
                .revokeOverride(
                        new OverrideRemoval(problemId, "c", calibrationId, digest),
                        TestCallTokens.ADMIN.id(),
                        null,
                        null);
    }

    @Test
    void manualLimitsRequireProblemServiceAdminAndAnExplicitNullableBaseline() throws Exception {
        String path = "/internal/admin/limits";
        String problem = "019c8e42-7f70-7000-8000-000000000010";
        String digest = "a".repeat(64);
        String body = """
                {"problemId":"%s","testcaseCount":2,"maxTestcaseIoBytes":0,"languageId":"cpp","kind":"BASE",
                 "cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,
                 "testDataDigest":"%s","expectedCalibrationId":null}
                """.formatted(problem, digest);
        String admin = problemService(TestCallTokens.ADMIN);
        mvc.perform(put(path)).andExpect(status().isUnauthorized());
        mvc.perform(put(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(put(path).header("Authorization", problemService(null))).andExpect(status().isUnauthorized());
        mvc.perform(put(path).header("Authorization", problemService(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        for (String invalid : List.of(
                body.replace("\"clockNs\":null,", ""),
                body.replace(",\"expectedCalibrationId\":null", ""),
                body.replace("\"maxTestcaseIoBytes\":0,", ""),
                body.replace("\"expectedCalibrationId\":null", "\"expectedCalibrationId\":\"invalid\""),
                body.replace("1000000000", "0"),
                body.replace("1000000000", "1.5"),
                body.replace("268435456", "9223372036854775808"),
                body.replace("\"clockNs\":null", "\"clockNs\":0"),
                body.replace("BASE", "OTHER"),
                body.replace("}", ",\"referenceSource\":\"not allowed\"}"))) {
            mvc.perform(put(path)
                            .header("Authorization", admin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(invalid))
                    .andExpect(status().isBadRequest());
        }
        rejectsInvalidCounts(body, () -> put(path).header("Authorization", admin));
        verifyNoInteractions(calibrations);
        mvc.perform(put(path)
                        .header("Authorization", admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(calibrations)
                .setLimits(
                        new SetProblemLimitsRequest(
                                problem, 2, 0, "cpp", "BASE", 1_000_000_000L, 256L << 20, null, digest, null),
                        TestCallTokens.ADMIN.id(),
                        null,
                        null);
    }

    @Test
    void limitsAllowOnlyProblemServiceForAnAdminAndRejectDuplicateLanguages() throws Exception {
        String path = "/internal/admin/limits?problemId=019c8e42-7f70-7000-8000-000000000010" + "&testDataDigest="
                + "0".repeat(64) + "&maxTestcaseIoBytes=0&languageIds=cpp";
        when(service.limits(anyString(), any(), anyString(), anyLong(), isNull()))
                .thenReturn(new com.cherryoj.judgingservice.api.JudgingDtos.LanguageLimitsList(List.of()));

        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization", problemService(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization", problemService(TestCallTokens.ADMIN)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"));
        String group = "019c8e42-7f70-7000-8000-000000000011";
        mvc.perform(get(path + "&limitSetId=" + group).header("Authorization", problemService(TestCallTokens.ADMIN)))
                .andExpect(status().isOk());
        verify(service).limits(anyString(), any(), anyString(), anyLong(), eq(group));
        mvc.perform(get(path + "&limitSetId=bad").header("Authorization", problemService(TestCallTokens.ADMIN)))
                .andExpect(status().isBadRequest());
        mvc.perform(get(path + "&languageIds=cpp").header("Authorization", problemService(TestCallTokens.ADMIN)))
                .andExpect(status().isBadRequest());
    }

    @Test
    void judgeNodeStatusRejectsAnonymousAndUserButAllowsAdminWithoutCaching() throws Exception {
        String path = "/internal/admin/judge-nodes";
        when(nodes.status())
                .thenReturn(new com.cherryoj.judgingservice.api.JudgeNodeDtos.NodeStatusList(
                        List.of(new com.cherryoj.judgingservice.api.JudgeNodeDtos.NodeStatus(
                                "judge-local-1",
                                List.of("cpp"),
                                true,
                                java.time.Instant.parse("2026-10-16T04:00:00Z")))));

        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).header("Authorization", gateway(TestCallTokens.USER)))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.items[0].endpoint").doesNotExist())
                .andExpect(jsonPath("$.items[0].lastSeenAt").value("2026-10-16T04:00:00Z"));
    }

    @Test
    void calibrationRejectsZeroMissingAndOverflowLimitsBeforeCallingService() throws Exception {
        String path = "/internal/admin/calibrations";
        String problem = "019c8e42-7f70-7000-8000-000000000010";
        String digest = "0".repeat(64);
        String body = """
                {"problemId":"%s","kind":"BASE","languageId":"cpp","testDataLocation":"/data/problems/p",
                 "testDataDigest":"%s","testcaseCount":2,"cpuNs":1,"clockNs":null,"memoryBytes":268435456,
                 "referenceSource":"int main(){}"}
                """.formatted(problem, digest);
        String authorization = problemService(TestCallTokens.ADMIN);
        rejectsInvalidCounts(body, () -> post(path).header("Authorization", authorization));
        for (String invalid : List.of(
                body.replace("\"cpuNs\":1", "\"cpuNs\":0"),
                body.replace("\"cpuNs\":1,", ""),
                body.replace("\"clockNs\":null", "\"clockNs\":0"),
                body.replace("\"cpuNs\":1", "\"cpuNs\":9223372036854775808"))) {
            mvc.perform(post(path)
                            .contentType(MediaType.APPLICATION_JSON)
                            .header("Authorization", authorization)
                            .content(invalid))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(calibrations);
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", authorization)
                        .content(body))
                .andExpect(status().isOk());
        verify(calibrations)
                .calibrate(
                        new CalibrationRequest(
                                problem,
                                "cpp",
                                "BASE",
                                "/data/problems/p",
                                digest,
                                2,
                                1,
                                268435456,
                                null,
                                "int main(){}",
                                null,
                                null),
                        TestCallTokens.ADMIN.id(),
                        null,
                        null);
    }

    @Test
    void trialRouteIsForSubmissionServiceOnly() throws Exception {
        String path = "/internal/submission/trials";
        String problemId = "019c8e42-7f70-7000-8000-000000000010";
        String body = """
                {"problemId":"%s",
                 "languageId":"cpp","source":"int main(){}",
                 "inputText":"","deadlineEpochMs":%d}
                """.formatted(problemId, System.currentTimeMillis() + 45000);
        mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());
        // 管理员经 gateway 来也不行；令牌发往别的服务（aud 不是 judging-service）→ 401；调用方不对 → 403。
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .header("Authorization", gateway(TestCallTokens.ADMIN)))
                .andExpect(status().isForbidden());
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .header(
                                "Authorization",
                                TestCallTokens.authorization(ServiceNames.SUBMISSION, ServiceNames.PROBLEM, null)))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .header("Authorization", problemService(null)))
                .andExpect(status().isForbidden());
        // 下游无需功能开关；正确凭据进入执行配置检查，错误凭据不能触及执行逻辑。
        verifyNoInteractions(executionProfiles);
        var rejected = mock(Rejected.class);
        when(rejected.reason()).thenReturn(Reason.TRIAL_BUDGET_EXCEEDED);
        when(executionProfiles.resolve(problemId, "cpp", Purpose.TRIAL, null)).thenThrow(rejected);
        var trial = mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .header(
                                "Authorization",
                                TestCallTokens.authorization(ServiceNames.SUBMISSION, ServiceNames.JUDGING, null)))
                .andExpect(request().asyncStarted())
                .andReturn();
        mvc.perform(asyncDispatch(trial))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("RUN_LIMIT_UNSUPPORTED"));
        verify(executionProfiles).resolve(problemId, "cpp", Purpose.TRIAL, null);
    }

    @Test
    void trialBodyAcceptsFullyEscapedCoreFieldsAndRejectsOneByteOverTheBudget() throws Exception {
        String path = "/internal/submission/trials";
        String authorization = TestCallTokens.authorization(ServiceNames.SUBMISSION, ServiceNames.JUDGING, null);
        String body = """
                {"problemId":"019c8e42-7f70-7000-8000-000000000010","languageId":"cpp",
                 "source":"%s","solutionSource":"%s","solutionPrefixLineCount":1,"inputText":"%s","deadlineEpochMs":1}
                """.formatted(
                        "\\u0001".repeat(ExecutionLimits.MAX_DRIVER_BYTES),
                        "\\u0002".repeat(ExecutionLimits.MAX_PREFIX_BYTES - 1) + "\\n"
                                + "\\u0003".repeat(ExecutionLimits.MAX_SOURCE_BYTES),
                        "\\u0004".repeat(ExecutionLimits.MAX_INPUT_BYTES));
        String atLimit = body + " ".repeat(ExecutionJsonLimits.INTERNAL_RUN_BYTES - body.length());

        mvc.perform(post(path)
                        .header("Authorization", authorization)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(atLimit + " "))
                .andExpect(status().isContentTooLarge());
        // 上限内的正文能正常解码，并进入已有的过期检查。
        mvc.perform(post(path)
                        .header("Authorization", authorization)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(atLimit))
                .andExpect(status().isGatewayTimeout());
    }

    private static String problemService(CallUser user) {
        return TestCallTokens.authorization(ServiceNames.PROBLEM, ServiceNames.JUDGING, user);
    }

    private static String gateway(CallUser user) {
        return TestCallTokens.authorization(ServiceNames.GATEWAY, ServiceNames.JUDGING, user);
    }
}
