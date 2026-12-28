package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.agent.model.AgentModel.Call;
import java.util.Map;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** 请求和通知走真实模块，出题器仅返回固定文件，模型根据回执申请应用。 */
@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class AgentGenerationHttpTests extends AgentBrowserHttpTest {
    private ObjectNode plan(String target) {
        var args = JSON.createObjectNode()
                .put("problemId", target.substring(ROOT.length() + 1))
                .put("generatorSource", "hidden-generator-code")
                .put("referenceSource", "hidden-solution-code")
                .put("languageId", "cpp");
        args.putObject("limits")
                .put("cpuNs", 1000000000L)
                .put("clockNs", 3000000000L)
                .put("memoryBytes", 268435456);
        var cases = args.putArray("cases");
        cases.addObject().put("name", "sample").put("generatorInput", "positive-seed");
        cases.addObject().put("name", "negative").put("generatorInput", "negative-seed");
        return args;
    }

    private Call applyFromReceipt(JsonNode request) {
        var messages = request.required("input");
        String facts = messages.get(messages.size() - 1).required("content").asString();
        var receipt = JSON.readTree(facts.substring(facts.indexOf('{'))).at("/toolResults/0");
        var digest = Pattern.compile("testDataDigest=([0-9a-f]{64})")
                .matcher(receipt.required("result").asString());
        if (!digest.find()) throw new IllegalStateException("缺少候选指纹");
        return call(
                "testdata_apply",
                Map.of(
                        "mode",
                        "APPEND",
                        "problemId",
                        receipt.required("problemId").asString(),
                        "jobId",
                        receipt.required("jobId").asString(),
                        "testDataDigest",
                        digest.group(1)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"COPILOT", "AUTONOMOUS"})
    void oneMessageGeneratesThenWaitsForIndependentApplicationApproval(String mode) throws Exception {
        String target = draft(admin, "gen-" + mode.toLowerCase(java.util.Locale.ROOT));
        var grants = config("testdata_generate", "testdata_apply");
        grants.put("autonomy", mode);
        String path = CHATS + "/"
                + admin.post(BOTS, grants, 200).at("/data/conversationId").asString();
        var args = plan(target);
        model.answer("", call("testdata_generate", args));
        model.followUp(this::applyFromReceipt);
        model.answer("候选已追加，未独立验题。");
        String run = send(path, "写一个生成器和标程，生成两组数据并追加。").required("runId").asString();
        boolean manual = mode.equals("COPILOT");
        if (manual) {
            var generation = pending(path);
            assertThat(generation.required("tool").asString()).isEqualTo("testdata_generate");
            var review = data(path + "/actions/" + generation.required("id").asString());
            assertThat(JSON.readTree(review.required("arguments").asString()).toString())
                    .isEqualTo(args.toString());
            assertThat(JSON.readTree(review.required("baseline").asString()).has("buildDigest"))
                    .isTrue();
            assertThat(data(target + "/authoring/jobs").required("items")).isEmpty();
            decide(path, generation, true, 204);
        }
        var apply = pending(path);
        assertThat(apply.required("tool").asString()).isEqualTo("testdata_apply");
        assertThat(apply.required("runId").asString()).isEqualTo(run);
        var build = data(path).at("/actions/1");
        assertThat(build.required("tool").asString()).isEqualTo("testdata_generate");
        assertThat(build.required("status").asString()).isEqualTo("SUCCEEDED");
        assertThat(build.required("approved").isNull()).isEqualTo(!manual);
        assertThat(build.required("summary").asString()).contains("未独立验题");
        String job = build.required("jobId").asString();
        String jobPath = target + "/authoring/jobs/" + job;
        assertThat(data(jobPath).at("/job/mode").asString()).isEqualTo("GENERATE_CASES");
        var candidate = data(jobPath + "/candidate?ordinal=2&testDataDigest=" + DIGEST);
        assertThat(candidate.required("input").asString()).isEqualTo("-3 -2\n");
        assertThat(candidate.required("output").asString()).isEqualTo("-5\n");
        var approval = data(path + "/actions/" + apply.required("id").asString());
        assertThat(JSON.readTree(approval.required("baseline").asString())
                        .required("verified")
                        .asBoolean())
                .isFalse();
        assertThat(data(target).required("testData").isNull()).isTrue();
        decide(path, apply, true, 204);
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(data(target).at("/testData/digest").asString()).isEqualTo(DIGEST);
        assertThat(model.requests).hasSize(3);
        assertThat(model.requests.toString())
                .contains("GENERATE_CASES", job, DIGEST)
                .doesNotContain("hidden-generator-code", "hidden-solution-code", "negative-seed", "-3 -2");
    }

    @Test
    void oldAuthorizationCannotStartThisModeAndGenerateHasClosedArguments() throws Exception {
        String target = draft(admin, "gen-closed");
        var args = plan(target);
        String id = args.required("problemId").asString();
        String previous = chat(bot("authoring_build"));
        var nested = args.deepCopy();
        nested.remove("problemId");
        nested.put("mode", "GENERATE_CASES");
        model.answer(
                "",
                call("authoring_build", Map.of("problemId", id, "input", nested.toString())),
                call("testdata_generate", args));
        model.answer("未生成");
        send(previous, "使用旧权限构建");
        var history = done(previous).required("actions");
        assertThat(history).hasSize(2);
        history.forEach(
                action -> assertThat(action.required("status").asString()).isEqualTo("FAILED"));
        String current = chat(bot("testdata_generate"));
        model.answer("", call("testdata_generate", args.put("mode", "ANSWERS_ONLY")));
        model.answer("无效计划");
        send(current, "生成");
        assertThat(done(current).at("/actions/0/status").asString()).isEqualTo("FAILED");
        assertThat(data(target + "/authoring/jobs").required("items")).isEmpty();
    }

    @Test
    void failedGeneratorWakesBotWithoutExposingLogsOrAllowingApplication() throws Exception {
        String target = draft(admin, "gen-failed");
        String path = chat(bot("testdata_generate"));
        model.answer("", call("testdata_generate", plan(target).put("generatorSource", "broken-generator")));
        model.answer("生成器执行失败，未写入数据。");
        send(path, "构建候选");
        decide(path, pending(path), true, 204);
        var action = done(path).at("/actions/0");
        assertThat(action.required("status").asString()).isEqualTo("FAILED");
        assertThat(model.requests).hasSize(2);
        assertThat(model.requests.toString())
                .contains("stage=GENERATOR", "AUTHORING_BUILD_FAILED")
                .doesNotContain("private-log", "sensitive-diagnostic", "broken-generator", "testDataDigest=");
        assertThat(data(target).required("testData").isNull()).isTrue();
    }

    @Test
    void generatedPairsCannotUpdateOnlyOutputs() throws Exception {
        String target = draft(admin, "gen-no-update");
        String path = chat(bot("testdata_generate", "testdata_apply"));
        var args = plan(target);
        model.answer("", call("testdata_generate", args));
        model.answer("候选已生成");
        send(path, "生成");
        decide(path, pending(path), true, 204);
        String job = done(path).at("/actions/0/jobId").asString();
        model.answer(
                "",
                call(
                        "testdata_apply",
                        Map.of(
                                "problemId",
                                args.required("problemId").asString(),
                                "jobId",
                                job,
                                "mode",
                                "UPDATE_OUTPUTS",
                                "testDataDigest",
                                DIGEST)));
        model.answer("操作不适用");
        send(path, "仅更新输出");
        var denied = done(path).at("/actions/0");
        assertThat(denied.required("status").asString()).isEqualTo("FAILED");
        assertThat(denied.required("summary").asString()).contains("只有生成答案");
        assertThat(data(target).required("testData").isNull()).isTrue();
    }
}
