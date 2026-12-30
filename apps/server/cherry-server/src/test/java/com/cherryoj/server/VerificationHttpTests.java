package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.problem.application.TestDataService;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** 可显式指定回环沙箱端口重放固定程序。默认只在进程内模拟节点，数据库、队列与管理员入口始终是真实的。 */
@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class VerificationHttpTests extends AgentBrowserHttpTest {
    static final String TREE = """
            #include <iostream>
            #include <sstream>
            #include <string>
            #include <vector>
            using namespace std;
            struct Node { int value; int child[2]={-1,-1}; };
            vector<Node> tree;
            bool first=true;
            void visit(int i) {
                if (i<0) return;
                visit(tree[i].child[0]);
                if (!first) cout<<',';
                first=false;
                cout<<tree[i].value;
                visit(tree[i].child[1]);
            }
            int main(){
                string text, token;
                getline(cin,text);
                if(text.size()<2) return 1;
                istringstream data(text.substr(1,text.size()-2));
                if(getline(data,token,',')&&token!="null") tree.push_back({stoi(token)});
                for(size_t i=0;i<tree.size();++i) {
                    for(int j=0;j<2 && getline(data,token,',');++j) {
                        if(token=="null") continue;
                        tree[i].child[j]=tree.size();
                        tree.push_back({stoi(token)});
                    }
                }
                cout<<'[';
                if(!tree.empty()) visit(0);
                cout<<']';
            }
            """;

    static ObjectNode exampleCheck(String id, boolean correct) {
        var body = JSON.createObjectNode()
                .put("problemId", id)
                .put("kind", "ORACLE")
                .putNull("version")
                .put("source", TREE)
                .putNull("candidateJobId");
        body.putArray("names");
        var cases = body.putArray("cases");
        cases.addObject().put("input", "[]").put("expected", "[]");
        cases.addObject().put("input", "[1,null,2,3,null,null,4]").put("expected", correct ? "[1,3,4,2]" : "[1,3,2,4]");
        return body;
    }

    static final String ORACLE = """
            #include <iostream>
            int main(){long long a,b; if(std::cin>>a>>b) std::cout<<a+b<<"\\n";}
            """;
    static final String INPUT = """
            #include <iostream>
            int main(){int a,b;std::cout<<((std::cin>>a>>b)&&a>=0?"OK":"FAIL negative");}
            """;
    static final String CUSTOM = """
            #include <iostream>
            #include <string>
            #include <sstream>
            int main(){size_t n,m;std::cin>>n>>m;std::cin.get();
            std::string x(n,0), y(m,0);std::cin.read(x.data(),n);std::cin.read(y.data(),m);
            int a,b,c;std::cout<<((std::istringstream(x)>>a>>b)&&(std::istringstream(y)>>c)&&a+b==c?"OK":"FAIL");}
            """;
    static final String BASE_PATH = "/test-data/verification";

    @Autowired
    TestDataService testData;

    private HttpServer judge;
    private final List<JsonNode> requests = new CopyOnWriteArrayList<>();

    private void node() throws Exception {
        var real = Integer.getInteger("verification.sandboxPort");
        if (real != null) {
            register(real);
            return;
        }
        judge = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        judge.createContext("/judge", exchange -> {
            try (exchange) {
                JsonNode request = JSON.readTree(exchange.getRequestBody());
                requests.add(request);
                var body = JSON.createObjectNode();
                var points = body.putArray("testcaseResults");
                int index = 0;
                boolean mismatch = false;
                for (var test : request.path("testcases")) {
                    var point = points.addObject().put("idx", ++index);
                    var input = test.path("input").asString();
                    if (test.has("expected")) {
                        String answer = input.equals("[]")
                                ? "[]"
                                : input.startsWith("[")
                                        ? "[1,3,4,2]"
                                        : input.startsWith("2 ") ? "5\n" : input.startsWith("-") ? "-5\n" : "78\n";
                        boolean ac = answer.trim()
                                .equals(test.path("expected").asString().trim());
                        point.put("verdict", ac ? "AC" : "WA");
                        if (!ac) {
                            mismatch = true;
                            point.putObject("output").put("excerpt", answer).put("bytes", answer.length());
                        }
                        body.put("verdict", mismatch ? "WA" : "AC");
                    } else {
                        String answer = input.startsWith("-") ? "FAIL negative" : "OK";
                        body.put("verdict", "RAN");
                        point.put("verdict", "RAN")
                                .putObject("output")
                                .put("excerpt", answer)
                                .put("bytes", answer.length());
                    }
                }
                if (request.required("source").asString().contains("missing_name")) {
                    body.remove("testcaseResults");
                    body.put("verdict", "CE").put("message", "missing_name was not declared");
                }
                byte[] bytes = JSON.writeValueAsBytes(body);
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        judge.start();
        register(judge.getAddress().getPort());
    }

    @AfterEach
    void close() {
        if (judge != null) judge.stop(0);
    }

    private ObjectNode run(String kind, String digest) {
        var body = JSON.createObjectNode()
                .put("clientRequestId", UUID.randomUUID().toString())
                .put("kind", kind)
                .put("version", 1)
                .put("testDataDigest", digest)
                .putNull("candidateJobId");
        body.putArray("names");
        return body;
    }

    private void save(String base, String kind, String source) throws Exception {
        admin.request("PUT", base + "/programs/" + kind, Map.of("version", 0, "source", source), 200);
    }

    private JsonNode report(String base, ObjectNode args, String status) throws Exception {
        String id = admin.post(base + "/runs", args, 202).at("/data/id").asString();
        assertThat(admin.post(base + "/runs", args, 202).at("/data/id").asString())
                .isEqualTo(id);
        return expect(base + "/runs/" + id, "/run/status", status);
    }

    @Test
    void isolatedSandboxSeparatesCompilerFailureFromExecution() throws Exception {
        var path = readySum("check-compile");
        var base = path + BASE_PATH;
        node();
        if (System.getProperty("verification.sandboxPort") != null)
            assertThat(judge).isNull();
        save(base, "INPUT", "int main() {return missing_name;}");
        var result = report(base, run("INPUT", data(path).at("/testData/digest").asString()), "FAILED");
        assertThat(result.at("/run/counts/executed").asInt()).isZero();
        assertThat(result.at("/run/counts/skipped").asInt()).isOne();
        assertThat(result.at("/points/0/verdict").asString()).isEqualTo("COMPILE_ERROR");
    }

    @Test
    void oversizedEscapedInputAndLargeAnswerDoNotBlockTheNextFile() throws Exception {
        String path = draft(admin, "check-capacity");
        var stream = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(stream)) {
            zip.setLevel(0);
            var files = Map.of(
                    "01.in",
                    "\001".repeat(3 << 20),
                    "01.out",
                    "5",
                    "02.in",
                    "2 3",
                    "02.out",
                    "x".repeat((1 << 20) + 1),
                    "03.in",
                    "2 3",
                    "03.out",
                    "5\n");
            for (var file : files.entrySet()) {
                zip.putNextEntry(new ZipEntry(file.getKey()));
                zip.write(file.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        var archive = stream.toByteArray();
        var upload = new TestDataService.ZipUpload(archive.length, () -> new ByteArrayInputStream(archive));
        var saved = testData.upload(
                path.substring(ROOT.length() + 1), upload, admin.id, new TestDataService.PrivateBaseline(null));
        node();
        var base = path + BASE_PATH;
        save(base, "ORACLE", ORACLE);
        var result = report(base, run("ORACLE", saved.digest()), "FAILED");
        assertThat(result.at("/run/counts/skipped").asInt()).isEqualTo(2);
        assertThat(result.at("/run/counts/executed").asInt()).isOne();
        assertThat(result.at("/run/counts/passed").asInt()).isOne();
        assertThat(result.at("/points/2/name").asString()).isEqualTo("03");
        assertThat(result.at("/points/2/verdict").asString()).isEqualTo("PASSED");
        if (judge != null) assertThat(requests).hasSize(1);
    }

    @Test
    void programsUseIndependentTrialsAndReportsStayBoundToTheirSnapshot() throws Exception {
        String path = draft(admin, "check-sum");
        String base = path + BASE_PATH;
        var cases = JSON.readTree("""
          {"baseDigest":null,"testcases":[{"name":"ok","input":"2 3","output":"5\\n"},
          {"name":"bad","input":"-3 -2","output":"12"}]}
          """);
        String digest =
                admin.patch(path + "/test-data", cases, 200).at("/data/digest").asString();
        node();
        assertThat(data(base).path("enabled").asBoolean()).isTrue();
        save(base, "ORACLE", ORACLE);
        save(base, "INPUT", INPUT);
        save(base, "CUSTOM", CUSTOM);
        var args = run("ORACLE", digest);
        var result = report(base, args, "FAILED");
        assertThat(result.at("/run/counts/executed").asInt()).isEqualTo(2);
        assertThat(result.at("/run/counts/passed").asInt()).isEqualTo(1);
        assertThat(result.at("/points/1/verdict").asString()).isEqualTo("MISMATCH");
        assertThat(result.at("/points/1/expected").asString()).isEqualTo("12");
        assertThat(result.at("/points/1/actual").asString()).isEqualTo("-5\n");
        assertThat(result.at("/run/stale").asBoolean()).isFalse();
        admin.post(base + "/runs", args.put("kind", "CUSTOM"), 409);
        var input = report(base, run("INPUT", digest), "FAILED");
        assertThat(input.at("/points/1/reason").asString()).isEqualTo("negative");
        var custom = run("CUSTOM", digest);
        custom.withArray("names").add("ok");
        assertThat(report(base, custom, "SUCCEEDED").path("points")).hasSize(1);
        if (judge != null) {
            assertThat(requests).hasSize(3);
            assertThat(requests.getLast().at("/testcases/0/input").asString()).isEqualTo("3 2\n2 35\n");
            assertThat(requests.getLast().at("/testcases/0/expected").isMissingNode())
                    .isTrue();
            assertThat(requests.getFirst().path("solutionSource").isMissingNode())
                    .isTrue();
        }
        assertThat(data(base).path("runs")).hasSize(3);
        assertThat(data(base).at("/runs/0/counts/passed").asInt()).isEqualTo(1);
        assertThat(data(path + "/authoring/jobs").path("items")).isEmpty();
        String job = result.at("/run/id").asString();
        admin.get(path + "/authoring/jobs/" + job, 404);
        admin.request("PUT", base + "/programs/ORACLE", Map.of("version", 0, "source", ORACLE), 409);
        admin.request("PUT", base + "/programs/ORACLE", Map.of("version", 1, "source", ORACLE + " "), 200);
        var old = data(base + "/runs/" + job);
        assertThat(old.at("/run/stale").asBoolean()).isTrue();
        assertThat(old.path("source").asString()).isEqualTo(ORACLE);
        admin.post(base + "/runs", run("ORACLE", digest), 409);
        admin.post(base + "/runs", run("INPUT", "0".repeat(64)), 409);
        var dup = run("INPUT", digest);
        dup.withArray("names").add("ok").add("ok");
        admin.post(base + "/runs", dup, 422);
        assertThat(data(path).at("/testData/digest").asString()).isEqualTo(digest);
    }

    @Test
    void archivedReceiptRemainsReadableWhenTheCurrentDataIsUnavailable() throws Exception {
        String path = readySum("lost-manifest");
        String base = path + BASE_PATH;
        node();
        save(base, "INPUT", INPUT);
        var result = report(base, run("INPUT", data(path).at("/testData/digest").asString()), "SUCCEEDED");
        var problemId = path.substring(ROOT.length() + 1);
        try (var directories =
                Files.newDirectoryStream(storage.resolve("testdata/.store/published"), problemId + "-*")) {
            var manifest = directories.iterator().next().resolve("testdata.json");
            var temporary = Files.move(manifest, manifest.resolveSibling("unavailable.json"));
            try {
                var history = data(base + "/runs/" + result.at("/run/id").asString());
                assertThat(history.at("/run/stale").asBoolean()).isTrue();
                assertThat(history.path("source").asString()).isEqualTo(INPUT);
                assertThat(history.path("points")).isEqualTo(result.path("points"));
                assertThat(data(base).at("/runs/0/stale").asBoolean()).isTrue();
            } finally {
                Files.move(temporary, manifest);
            }
        }
    }

    @Test
    void uncommittedCandidateCanBeCheckedButBecomesStaleWhenApplied() throws Exception {
        var path = draft(admin, "check-candidate");
        var jobs = path + "/authoring/jobs";
        String base = path + BASE_PATH;
        var plan = JSON.readTree("""
            {"kind":"BUILD","rowVersion":0,"input":{"mode":"ANSWERS_ONLY","languageId":"cpp","referenceSource":"reference",
            "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
            "cases":[{"name":"sample","input":"2 3\\n"},{"name":"negative","input":"-3 -2\\n"}]}}
            """);
        var id = admin.post(jobs, plan, 202).at("/data/job/id").asString();
        expect(jobs + "/" + id, "/job/status", "SUCCEEDED");
        node();
        save(base, "ORACLE", ORACLE);
        var result = report(base, run("ORACLE", DIGEST).put("candidateJobId", id), "SUCCEEDED");
        assertThat(result.at("/run/counts/passed").asInt()).isEqualTo(2);
        assertThat(data(path).path("testData").isNull()).isTrue();
        admin.post(
                jobs + "/" + id + "/apply", Map.of("rowVersion", 0, "testDataDigest", DIGEST, "mode", "REPLACE"), 200);
        assertThat(data(base).at("/runs/0/stale").asBoolean()).isTrue();
        admin.post(base + "/runs", run("ORACLE", DIGEST).put("candidateJobId", id), 409);
    }

    @Test
    void publishedDataIsReadOnlyAndRequiresAdministratorWithAnUnchangedSession() throws Exception {
        var path = publishedSum("public-check");
        var base = path + BASE_PATH;
        var previous = data(path);
        var digest = previous.at("/testData/digest").asString();
        node();
        save(base, "ORACLE", ORACLE);
        assertThat(report(base, run("ORACLE", digest), "SUCCEEDED")
                        .at("/run/counts/passed")
                        .asInt())
                .isEqualTo(1);
        assertThat(data(path)).isEqualTo(previous);
        admin.expected = UUID.randomUUID().toString();
        admin.post(base + "/runs", run("ORACLE", digest), 409);
        anotherAccount("verify-reader", "USER").get(base, 403);
    }

    private String startCheck(String mode) throws Exception {
        return startCheck(mode, "testdata_verify");
    }

    private String startCheck(String mode, String... tools) throws Exception {
        var grants = config(tools);
        grants.put("autonomy", mode);
        grants.put("maxSteps", 12);
        String chat = CHATS + "/"
                + admin.post(BOTS, grants, 200).at("/data/conversationId").asString();
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "核对测试数据",
                                "plan",
                                "我来核对。",
                                "delivery",
                                "GENERAL",
                                "publishOnly",
                                false,
                                "languageIds",
                                List.of("cpp"))));
        return chat;
    }

    private JsonNode toolResults(JsonNode request) {
        return context(request).required("toolResults");
    }

    private JsonNode context(JsonNode request) {
        return request.required("input")
                .valueStream()
                .map(line -> line.required("content").asString())
                .filter(text -> text.startsWith("工作记录（数据）\n"))
                .map(text -> JSON.readTree(text.substring(text.indexOf('{'))))
                .findFirst()
                .orElseThrow();
    }

    @Test
    void botChecksItsGeneratedCandidateBeforeApplyingAndReportsOnlyTheCheckedSubset() throws Exception {
        String path = readySum("bot-candidate");
        node();
        var chat = startCheck("AUTONOMOUS", "testdata_generate", "testdata_verify", "testdata_apply");
        var id = path.substring(ROOT.length() + 1);
        model.answer("", call("testdata_generate", AgentGenerationHttpTests.plan(path)));
        model.followUp(request -> {
            var job = toolResults(request).get(0).required("jobId").asString();
            var args = exampleCheck(id, true)
                    .putNull("cases")
                    .put("source", ORACLE)
                    .put("candidateJobId", job);
            args.withArray("names").add("sample");
            return call("testdata_verify", args);
        });
        model.followUp(request -> {
            var history = toolResults(request);
            var proof = JSON.readTree(history.get(0).required("result").asString());
            if (!proof.path("passed").asBoolean() || proof.at("/counts/passed").asInt() != 1)
                throw new IllegalStateException("没有核对候选");
            return call(
                    "testdata_apply",
                    Map.of(
                            "problemId",
                            id,
                            "jobId",
                            history.get(1).required("jobId").asString(),
                            "mode",
                            "APPEND",
                            "testDataDigest",
                            DIGEST));
        });
        model.answer("全部三组均已验证通过，也已正式提交。");
        send(chat, "生成两组新数据，单独验证其中的 sample，再请我批准追加。");
        var action = pending(chat);
        assertThat(action.path("tool").asString()).isEqualTo("testdata_apply");
        assertThat(data(path).at("/testData/testcaseCount").asInt()).isOne();
        decide(chat, action, true, 204);
        var state = done(chat);
        assertThat(data(path).at("/testData/testcaseCount").asInt()).isEqualTo(3);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        assertThat(state.at("/runs/0/workspace/dataVerification/stale").asBoolean())
                .isTrue();
        assertThat(state.path("messages").toString())
                .contains("实测 1/1 通过", "已确认应用", "当前有 3 组")
                .doesNotContain("全部三组均已验证通过", "已正式提交");
        // authoredHere 可以复用本次模型自己写的生成计划。工具的回执不能携带源码或参数，
        // 库中候选的内容在所有上下文里都不可见。
        assertThat(model.requests.toString()).doesNotContain("-3 -2", "private-log", "private-output");
        model.requests.stream()
                .skip(1)
                .forEach(request -> assertThat(toolResults(request).toString())
                        .doesNotContain(
                                "hidden-generator-code", "positive-seed", "hidden-solution-code", "negative-seed"));
    }

    @Test
    void approvalUsesTheSavedProgramAndOnlySendsTheReceiptToTheModel() throws Exception {
        var path = readySum("check-approved");
        node();
        var base = path + BASE_PATH;
        save(base, "INPUT", INPUT + "// private-code");
        var chat = startCheck("COPILOT");
        var args = exampleCheck(path.substring(ROOT.length() + 1), true)
                .put("kind", "INPUT")
                .put("version", 1)
                .putNull("source")
                .putNull("cases");
        model.answer("", call("testdata_verify", args));
        model.answer("已正式提交，误报99/99。");
        send(chat, "用输入检查程序验证当前数据");
        var action = pending(chat);
        var review = data(chat + "/actions/" + action.required("id").asString());
        assertThat(review.path("baseline").asString())
                .contains("CURRENT", "INPUT")
                .doesNotContain("private-code");
        assertThat(data(base).path("runs")).isEmpty();
        decide(chat, action, true, 204);
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        var proof = state.at("/runs/0/workspace/dataVerification");
        assertThat(proof.at("/counts/executed").asInt()).isOne();
        assertThat(proof.path("target").asString()).isEqualTo("CURRENT");
        assertThat(state.path("messages").toString()).contains("实测 1/1 通过").doesNotContain("99/99");
        assertThat(model.requests.toString()).doesNotContain("private-code", "2 3");
        assertThat(data(base + "/runs/" + proof.path("runId").asString())
                        .path("source")
                        .asString())
                .contains("private-code");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void staleProgramOrDataCannotBeApprovedAndARejectionCannotBecomeSuccessInChat(boolean changeProgram)
            throws Exception {
        var path = readySum(changeProgram ? "check-reject-program" : "check-reject-data");
        node();
        var base = path + BASE_PATH;
        save(base, "INPUT", INPUT);
        var chat = startCheck("COPILOT");
        var args = exampleCheck(path.substring(ROOT.length() + 1), true)
                .put("kind", "INPUT")
                .put("version", 1)
                .putNull("source")
                .putNull("cases");
        model.answer("", call("testdata_verify", args));
        model.answer("刚刚验证过，全部通过。");
        send(chat, "核对当前数据");
        var action = pending(chat);
        if (changeProgram) {
            admin.request("PUT", base + "/programs/INPUT", Map.of("version", 1, "source", INPUT + " "), 200);
        } else {
            String digest = data(path).at("/testData/digest").asString();
            admin.patch(
                    path + "/test-data",
                    Map.of(
                            "baseDigest",
                            digest,
                            "testcases",
                            List.of(Map.of("name", "one", "input", "100 41", "output", "141"))),
                    200);
        }
        decide(chat, action, true, 409);
        assertThat(pending(chat).get("id")).isEqualTo(action.get("id"));
        decide(chat, action, false, 204);
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString()).contains("已拒绝", "未执行").doesNotContain("全部通过");
        assertThat(model.requests.toString()).doesNotContain("100 41");
        assertThat(data(base).path("runs")).isEmpty();
        assertThat(requests).isEmpty();
    }

    @Test
    void botCannotVerifyPublicDataOrClaimItRan() throws Exception {
        var path = publishedSum("check-private-only");
        node();
        var chat = startCheck("AUTONOMOUS");
        model.answer("", call("testdata_verify", exampleCheck(path.substring(ROOT.length() + 1), true)));
        model.answer("已正式提交，全部通过。");
        send(chat, "验证这道题");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString()).contains("未执行").doesNotContain("已正式提交", "全部通过");
        assertThat(data(path + BASE_PATH).path("runs")).isEmpty();
        assertThat(requests).isEmpty();
    }

    @Test
    void independentOracleRecalculatesCompactTreeAndAllowsTheBotToFixItsOwnExpectation() throws Exception {
        var path = readySum("check-tree");
        node();
        var before = data(path);
        var chat = startCheck("AUTONOMOUS");
        String id = path.substring(ROOT.length() + 1);
        model.answer("", call("testdata_verify", exampleCheck(id, false)));
        model.followUp(request -> {
            var messages = request.required("input");
            String content =
                    messages.get(messages.size() - 1).required("content").asString();
            var facts = JSON.readTree(content.substring(content.indexOf('{')));
            var proof = facts.at("/workspace/dataVerification");
            if (!proof.path("failedOrdinals").toString().equals("[2]")
                    || proof.path("passed").asBoolean()) throw new IllegalStateException("没有收到自编对照的失败序号");
            return call("testdata_verify", exampleCheck(id, true));
        });
        model.answer("已实际提交了100次。");
        send(chat, "独立验证树的自编对照，算错的预期自行纠正后重新验证");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        assertThat(state.path("messages").toString())
                .contains("自编对照", "实测 2/2 通过")
                .doesNotContain("100次");
        var runs = data(path + BASE_PATH);
        assertThat(runs.path("programs")).isEmpty();
        assertThat(runs.path("runs")).hasSize(2);
        assertThat(runs.at("/runs/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(runs.at("/runs/1/counts/passed").asInt()).isOne();
        var first = data(path + BASE_PATH + "/runs/" + runs.at("/runs/1/id").asString());
        assertThat(first.at("/points/1/actual").asString()).isEqualTo("[1,3,4,2]");
        assertThat(model.requests.stream().toList().get(2).toString()).doesNotContain("[1,3,4,2]");
        assertThat(data(path)).isEqualTo(before);
    }

    private static ObjectNode sumExamples(String id, List<Integer> wrong, int... ordinals) {
        var args = exampleCheck(id, true).put("source", ORACLE);
        var cases = args.putArray("cases");
        for (int n : ordinals) {
            int a = n + 10;
            cases.addObject().put("input", a + " " + (78 - a)).put("expected", wrong.contains(n) ? "79\n" : "78\n");
        }
        return args;
    }

    @Test
    void subsetRetainsOriginalOrdinalsAndCannotCompleteUntilAllOriginalCasesAreRetested() throws Exception {
        var path = readySum("check-subset");
        String id = path.substring(ROOT.length() + 1);
        node();
        var chat = startCheck("AUTONOMOUS");
        var receipts = new CopyOnWriteArrayList<JsonNode>();
        var first = sumExamples(id, List.of(6, 7), 1, 2, 3, 4, 5, 6, 7, 8);
        model.answer("", call("testdata_verify", first));
        for (var next : List.of(
                first,
                sumExamples(id, List.of(6), 5, 6, 7),
                sumExamples(id, List.of(), 6, 7),
                sumExamples(id, List.of(), 1, 2, 3, 4, 5, 6, 7, 8))) {
            model.followUp(request -> {
                receipts.add(JSON.readTree(
                        toolResults(request).get(0).required("result").asString()));
                return call("testdata_verify", next);
            });
        }
        model.answer("99/99 全部完成");
        send(chat, "核对全部八组，对失败组先做单独复验再完整复验");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        assertThat(receipts).hasSize(4);
        var afterSubset = context(model.requests.stream().toList().get(5));
        assertThat(afterSubset.required("originalExamples")).isEqualTo(first.required("cases"));
        assertThat(receipts.get(0).at("/coverage/verdictCounts/MISMATCH").asInt())
                .isEqualTo(2);
        assertThat(receipts.get(1).at("/coverage/unchangedRounds").asInt()).isOne();
        var partial = receipts.get(2);
        assertThat(partial.at("/coverage/originalTotal").asInt()).isEqualTo(8);
        assertThat(partial.at("/coverage/originalOrdinals").toString()).isEqualTo("[5,6,7]");
        assertThat(partial.at("/coverage/changedOrdinals").toString()).isEqualTo("[7]");
        assertThat(partial.path("failedOrdinals").toString()).isEqualTo("[2]");
        var subset = receipts.get(3);
        assertThat(subset.at("/counts/passed").asInt()).isEqualTo(2);
        assertThat(subset.required("passed").asBoolean()).isFalse();
        assertThat(subset.at("/coverage/fullBatch").asBoolean()).isFalse();
        assertThat(subset.path("reason").asString()).contains("完整复验");
        var complete = state.at("/runs/0/workspace/dataVerification");
        assertThat(complete.required("passed").asBoolean()).isTrue();
        assertThat(complete.at("/coverage/fullBatch").asBoolean()).isTrue();
        assertThat(complete.at("/coverage/changedOrdinals").toString()).isEqualTo("[6,7]");
        assertThat(complete.at("/coverage/verdictCounts/PASSED").asInt()).isEqualTo(8);
        assertThat(state.path("messages").toString())
                .contains("实测 8/8 通过", "第 6、7 组预期")
                .doesNotContain("99/99");
    }
}
