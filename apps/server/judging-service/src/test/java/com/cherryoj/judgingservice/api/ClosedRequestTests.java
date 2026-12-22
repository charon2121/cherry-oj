package com.cherryoj.judgingservice.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.http.StrictJson;
import com.cherryoj.judgingservice.trial.CustomRunDtos;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

class ClosedRequestTests {
    private final UUID id = UUID.randomUUID();
    private final JsonMapper json;

    ClosedRequestTests() {
        var builder = JsonMapper.builder();
        new StrictJson().customize(builder);
        json = builder.build();
    }

    @Test
    void optionalFieldsMayBeAbsentButNeverNullAndZeroPrefixLinesArePreserved() {
        var formal = new SubmissionExecutionProfileController.Request(id.toString(), "cpp", null);
        var acm = new CustomRunDtos.Request(id, "cpp", "main", null, null, "", 1L);
        var core = new CustomRunDtos.Request(id, "cpp", "driver", "code", 0, "", 1L);
        for (var request : List.of(new JudgeNodeDtos.Heartbeat("node", id.toString()), formal, acm, core)) {
            String body = json.writeValueAsString(request);
            var type = request.getClass();
            assertThat(json.readValue(body, type)).isEqualTo(request);
            rejectField(request, "\"other\":1");
        }
        rejectField(formal, "\"purpose\":null");
        rejectField(acm, "\"solutionSource\":null");
        rejectField(acm, "\"solutionPrefixLineCount\":null");
        rejectField(acm, "\"solutionSource\":\"code\",\"solutionPrefixLineCount\":0.5");
    }

    private void rejectField(Record request, String field) {
        String body = json.writeValueAsString(request);
        String invalid = body.substring(0, body.length() - 1) + "," + field + "}";
        assertThatThrownBy(() -> json.readValue(invalid, request.getClass()))
                .as(field)
                .isInstanceOf(JacksonException.class);
    }
}
