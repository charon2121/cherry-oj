package com.cherryoj.gatewayservice.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.gatewayservice.submission.SubmissionController;
import com.cherryoj.gatewayservice.trial.CustomRunController;
import com.cherryoj.http.StrictJson;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

class ClosedRequestTests {
    @Test
    void unknownFieldsAreRejectedBeforeTheGatewayReencodesTheRequest() {
        var builder = JsonMapper.builder();
        new StrictJson().customize(builder);
        var json = builder.build();
        UUID id = UUID.randomUUID();
        for (var request : List.of(
                new AuthController.LoginRequest("alice", "password"),
                new AuthController.ChangePasswordRequest("old-password", "new-password"),
                new AdminUserController.CreateUserRequest("alice"),
                new AdminUserController.UpdateUserStatusRequest("ACTIVE", 0),
                new AdminUserController.ResetUserPasswordRequest(0),
                new SubmissionController.Create(id, "cpp", "int main() {}"),
                new CustomRunController.Request(id, "cpp", "int main() {}", ""))) {
            String body = json.writeValueAsString(request);
            var type = request.getClass();
            assertThat(json.readValue(body, type)).isEqualTo(request);
            String extra = body.substring(0, body.length() - 1) + ",\"extra\":null}";
            assertThatThrownBy(() -> json.readValue(extra, type))
                    .as(type.getName())
                    .isInstanceOf(JacksonException.class);
        }
    }
}
