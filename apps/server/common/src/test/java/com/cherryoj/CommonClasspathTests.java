package com.cherryoj;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.contract.ContractDefinition;
import java.io.IOException;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class CommonClasspathTests {
    @Test
    void sharedContractsLoadWithoutApplicationInfrastructure() throws IOException {
        var loader = ContractDefinition.class.getClassLoader();
        for (String resource : List.of(
                "org/springframework/core/SpringVersion.class",
                "jakarta/servlet/Servlet.class",
                "org/apache/catalina/startup/Tomcat.class",
                "org/flywaydb/core/Flyway.class",
                "io/lettuce/core/RedisClient.class",
                "com/rabbitmq/client/ConnectionFactory.class")) {
            assertThat(loader.getResource(resource)).as(resource).isNull();
        }
        var json = JsonMapper.shared();
        try (var input = loader.getResourceAsStream("contracts/languages.json")) {
            assertThat(input).isNotNull();
            assertThat(json.readTree(input).required("languages").isObject()).isTrue();
        }
        var derivation = new ContractDefinition("/contracts/execution-profile.schema.json", "LimitDerivation");
        assertThat(derivation.matches(json.createObjectNode())).isFalse();
    }
}
