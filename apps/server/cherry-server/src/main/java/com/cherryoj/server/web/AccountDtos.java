package com.cherryoj.server.web;

import com.cherryoj.account.application.UserView;
import com.cherryoj.account.domain.UserRole;
import com.cherryoj.account.domain.UserStatus;
import com.cherryoj.contract.States;
import com.cherryoj.json.ClosedRequest;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

final class AccountDtos {
    private AccountDtos() {}

    private static final String USERNAME = "^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$";

    record Login(
            @NotBlank @Pattern(regexp = USERNAME) String username,
            @NotBlank @Size(max = 128) String password) implements ClosedRequest {}

    record ChangePassword(
            @NotBlank @Size(max = 128) String currentPassword,
            @NotBlank @Size(min = 12, max = 128) String newPassword) implements ClosedRequest {}

    record CreateUser(@NotBlank @Pattern(regexp = USERNAME) String username) implements ClosedRequest {}

    record UpdateStatus(
            @NotBlank @Pattern(regexp = States.USER_STATUS_PATTERN)
            String status,

            @NotNull @Min(0) Long rowVersion) implements ClosedRequest {}

    record ResetPassword(@NotNull @Min(0) Long rowVersion) implements ClosedRequest {}

    record Csrf(String token, String headerName) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Session(boolean authenticated, Account user) {}

    record Created(Account user, String temporaryPassword) {}

    record Reset(String temporaryPassword) {}

    record UserList(List<Account> items) {}

    record Account(
            String id,
            String username,
            UserRole role,
            UserStatus status,
            boolean passwordChangeRequired,
            Instant createdAt,
            Instant updatedAt,
            long rowVersion) {
        static Account from(UserView view) {
            return new Account(
                    view.id(),
                    view.username(),
                    view.role(),
                    view.status(),
                    view.passwordChangeRequired(),
                    view.createdAt().toInstant(ZoneOffset.UTC),
                    view.updatedAt().toInstant(ZoneOffset.UTC),
                    view.rowVersion());
        }
    }
}
