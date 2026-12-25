package com.cherryoj.server.web;

import static com.cherryoj.server.web.AccountDtos.*;

import com.cherryoj.account.application.UserAdministrationService;
import com.cherryoj.account.domain.UserStatus;
import com.cherryoj.server.web.api.ApiSuccess;
import com.cherryoj.server.web.api.PagePagination;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import java.net.URI;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/users")
final class AdminUsersController {
    private static final String ID = "^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$";
    private final UserAdministrationService users;

    AdminUsersController(UserAdministrationService users) {
        this.users = users;
    }

    @GetMapping
    ApiSuccess<UserList> list(
            @RequestParam(defaultValue = "1") @Min(1) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var result = users.listUsers(page, size);
        return ApiSuccess.of(
                new UserList(result.items().stream().map(Account::from).toList()),
                requestId,
                new PagePagination(result.page(), result.size(), result.totalElements(), result.totalPages()));
    }

    @PostMapping
    ResponseEntity<ApiSuccess<Created>> create(
            @Valid @RequestBody CreateUser create,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var result = users.createUser(admin, create.username());
        return ResponseEntity.created(
                        URI.create("/api/admin/users/" + result.user().id()))
                .body(ApiSuccess.of(new Created(Account.from(result.user()), result.temporaryPassword()), requestId));
    }

    @PatchMapping("/{userId}/status")
    ApiSuccess<Account> status(
            @PathVariable @Pattern(regexp = ID) String userId,
            @Valid @RequestBody UpdateStatus change,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var result = users.updateStatus(admin, userId, UserStatus.valueOf(change.status()), change.rowVersion());
        return ApiSuccess.of(Account.from(result), requestId);
    }

    @PostMapping("/{userId}/password-reset")
    ApiSuccess<Reset> reset(
            @PathVariable @Pattern(regexp = ID) String userId,
            @Valid @RequestBody ResetPassword reset,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var result = users.resetPassword(admin, userId, reset.rowVersion());
        return ApiSuccess.of(new Reset(result.temporaryPassword()), requestId);
    }
}
