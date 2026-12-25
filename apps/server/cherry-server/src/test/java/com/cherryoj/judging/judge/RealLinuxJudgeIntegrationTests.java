package com.cherryoj.judging.judge;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.judging.config.JudgingProperties;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.ObjectMapper;

@EnabledIfEnvironmentVariable(named = "CHERRY_REAL_JUDGE_URL", matches = "https?://.+")
class RealLinuxJudgeIntegrationTests {

    @Test
    void aPlusBReturnsAcWaAndCeThroughTheProductionHttpClient() throws Exception {
        String endpoint = System.getenv("CHERRY_REAL_JUDGE_URL");
        var properties = new JudgingProperties(Duration.ofSeconds(60));
        var json = new ObjectMapper();
        var client = new HttpJudgeGateway(HttpClient.newHttpClient(), json, properties);

        var ac = client.judge(endpoint, request("""
                #include <iostream>
                int main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}
                """), null);
        var wa = client.judge(endpoint, request("""
                #include <iostream>
                int main(){long long a,b;std::cin>>a>>b;std::cout<<a-b<<"\\n";}
                """), null);
        var ce = client.judge(endpoint, request("int main( {"), null);

        assertThat(ac.verdict()).isEqualTo("AC");
        assertThat(wa.verdict()).isEqualTo("WA");
        assertThat(ce.verdict()).isEqualTo("CE");
        assertThat(ac.cpuNs()).isNotNegative();
        assertThat(ac.memoryBytes()).isNotNegative();
        assertThat(ac.testDataDigest()).matches("[a-f0-9]{64}");
        assertThat(wa.testDataDigest()).isEqualTo(ac.testDataDigest());
        assertThat(ce.testDataDigest()).isEqualTo(ac.testDataDigest());

        assertThat(ac.testcaseResults()).isNotEmpty();
        assertThat(wa.testcaseResults()).isNotEmpty();
        int testcaseCount = ac.testcaseResults().size();
        // 远程节点的数据目录不一定在本机可见。CI 另传仓库中的原始清单，独立核对实际发布的数据。
        String manifestPath = System.getenv("CHERRY_REAL_JUDGE_MANIFEST");
        if (manifestPath != null) {
            var manifest = json.readTree(Files.readString(Path.of(manifestPath)));
            assertThat(ac.testDataDigest())
                    .isEqualTo(manifest.required("digest").stringValue());
            assertThat(testcaseCount)
                    .isEqualTo(manifest.required("testcaseCount").intValue());
        }
        assertThat(ac.consistentProgramResult(testcaseCount)).isTrue();
        assertThat(wa.consistentProgramResult(testcaseCount)).isTrue();
        assertThat(ce.consistentProgramResult(testcaseCount)).isTrue();
    }

    private static JudgeGateway.JudgeRequest request(String source) {
        return new JudgeGateway.JudgeRequest(
                UUID.randomUUID().toString(),
                "a-plus-b",
                System.getenv().getOrDefault("CHERRY_REAL_JUDGE_TEST_DATA_LOCATION", "/data/problems/a-plus-b"),
                "cpp",
                source,
                null,
                new JudgeLimits(1_000_000_000L, 268_435_456L, null),
                "submit");
    }
}
