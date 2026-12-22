package com.cherryoj.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

class StrictJsonTests {
    enum Mode {
        ACTIVE,
        DISABLED
    }

    record Payload(long version, Boolean enabled, Mode mode, String text) {}

    private final JsonMapper json;

    StrictJsonTests() {
        var builder = JsonMapper.builder();
        new StrictJson().customize(builder);
        json = builder.build();
    }

    @Test
    void zeroFalseAndEmptyTextSurviveAndOptionalValuesStayNull() {
        assertThat(json.readValue("""
                {"version":0,"enabled":false,"mode":"ACTIVE","text":""}
                """, Payload.class)).isEqualTo(new Payload(0, false, Mode.ACTIVE, ""));
        assertThat(json.readValue("""
                {"version":1,"enabled":null,"mode":null}
                """, Payload.class)).isEqualTo(new Payload(1, null, null, null));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "{\"version\":null}",
                "{\"version\":2.1}",
                "{\"version\":\"2\"}",
                "{\"version\":1,\"version\":0}",
                "{\"version\":1} {}",
                "{\"version\":2,\"enabled\":1}",
                "{\"version\":2,\"enabled\":\"false\"}",
                "{\"version\":2,\"enabled\":\"\"}",
                "{\"version\":2,\"mode\":0}",
                "{\"version\":2,\"mode\":\"0\"}",
                "{\"version\":2,\"mode\":\"OTHER\"}",
                "{\"version\":2,\"text\":true}",
                "{\"version\":2,\"text\":0}",
                "{\"version\":2,\"text\":0.5}"
            })
    void invalidScalarsCannotBecomeValidFieldValues(String content) {
        assertThatThrownBy(() -> json.readValue(content, Payload.class)).isInstanceOf(JacksonException.class);
    }
}
