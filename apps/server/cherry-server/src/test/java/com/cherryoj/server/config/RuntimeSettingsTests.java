package com.cherryoj.server.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class RuntimeSettingsTests {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withUserConfiguration(RuntimeSettings.class);

    @Test
    void defaultServerDoesNotAcceptNewSubmissionsUntilTasksAreEnabled() {
        context.run(app -> {
            assertThat(app).hasNotFailed();
            var env = app.getEnvironment();
            assertThat(env.getProperty("cherry.submission.accepting")).isEqualTo("false");
            assertThat(env.getProperty("cherry.formal.parallelism")).isEqualTo("2");
            assertThat(env.getProperty("cherry.tasks.authoring-parallelism")).isEqualTo("1");
            assertThat(env.getProperty("cherry.tasks.agent-parallelism")).isEqualTo("4");
            assertThat(env.getProperty("cherry.browser.origin")).isEqualTo("http://cherry.localhost:5174");
        });
    }

    @Test
    void springDurationOverridesCanUseMillisecondsWithinTheSameCeiling() {
        context.withPropertyValues("cherry.judging.judge-timeout=600000ms")
                .run(app -> assertThat(app).hasNotFailed());
        context.withPropertyValues("cherry.judging.judge-timeout=600001ms")
                .run(app -> assertThat(app.getStartupFailure()).hasMessageContaining("CHERRY_JUDGE_TIMEOUT"));
    }

    @Test
    void acceptsInclusiveBoundsAndResolvesSharedVariables() {
        context.withPropertyValues(
                        "CHERRY_SERVER_TASKS_ENABLED=true",
                        "CHERRY_FORMAL_PARALLELISM=32",
                        "CHERRY_AGENT_PARALLELISM=1",
                        "CHERRY_AUTHORING_PARALLELISM=32",
                        "CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE=10",
                        "CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET=3m",
                        "CHERRY_JUDGE_TIMEOUT=600s",
                        "CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE=104857600B",
                        "CHERRY_TEST_DATA_MAX_REQUEST_SIZE=103424KB",
                        "CHERRY_TEST_DATA_MAX_EXPANDED_SIZE=64MB",
                        "CHERRY_TEST_DATA_MAX_ENTRY_SIZE=64MB")
                .run(app -> {
                    assertThat(app).hasNotFailed();
                    var env = app.getEnvironment();
                    assertThat(env.getProperty("cherry.submission.accepting")).isEqualTo("true");
                    assertThat(env.getProperty("cherry.problem.judging.request-timeout"))
                            .isEqualTo("600s");
                    assertThat(env.getProperty("spring.servlet.multipart.max-file-size"))
                            .isEqualTo("104857600B");
                });
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "CHERRY_SUBMISSION_ACCEPTING=1",
                "CHERRY_FORMAL_PARALLELISM=0",
                "CHERRY_AUTHORING_PARALLELISM=33",
                "CHERRY_AGENT_PARALLELISM=0",
                "CHERRY_AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS=86399",
                "CHERRY_CUSTOM_RUN_ENABLED=maybe",
                "CHERRY_CUSTOM_RUN_MAX_CONCURRENCY=65",
                "CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET=181s",
                "CHERRY_JUDGE_NODE_LEASE_DURATION=6m",
                "CHERRY_JUDGE_TIMEOUT=0s",
                "CHERRY_JUDGE_TIMEOUT=1h",
                "CHERRY_JUDGE_TIMEOUT=600",
                "CHERRY_JUDGE_TIMEOUT=600000ms",
                "CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE=9",
                "CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE=104857601B",
                "CHERRY_TEST_DATA_MAX_REQUEST_SIZE=100MB",
                "CHERRY_TEST_DATA_MAX_REQUEST_SIZE=102MB",
                "CHERRY_TEST_DATA_MAX_EXPANDED_SIZE=63MB",
                "CHERRY_TEST_DATA_MAX_EXPANDED_SIZE=2GB",
                "CHERRY_TEST_DATA_MAX_EXPANDED_SIZE=9999999999GB",
                "CHERRY_TEST_DATA_MAX_ENTRY_SIZE=65MB",
                "CHERRY_TEST_DATA_MAX_FILES=1",
                "CHERRY_TEST_DATA_MAX_COMPRESSION_RATIO=101",
                "CHERRY_TEST_DATA_MAX_COMPRESSION_RATIO=1.5",
                "CHERRY_PROBLEM_PACKAGE_MAX_SIZE=129MB"
            })
    void rejectsInvalidSettingsBeforeStartingServices(String setting) {
        context.withPropertyValues(setting).run(app -> {
            assertThat(app).hasFailed();
            assertThat(app.getStartupFailure()).hasMessageContaining(setting.split("=")[0]);
        });
    }
}
