package com.cherryoj.server.web;

import static com.cherryoj.server.web.AccountDtos.*;

import com.cherryoj.account.application.AuthenticationService;
import com.cherryoj.server.web.api.ApiSuccess;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
final class AuthController {
    private final AuthenticationService accounts;
    private final BrowserSessions sessions;
    private final LoginThrottle throttle;

    AuthController(AuthenticationService accounts, BrowserSessions sessions, LoginThrottle throttle) {
        this.accounts = accounts;
        this.sessions = sessions;
        this.throttle = throttle;
    }

    @GetMapping("/csrf")
    ApiSuccess<Csrf> csrf(CsrfToken csrf, HttpServletRequest request) {
        return ApiSuccess.of(
                new Csrf(csrf.getToken(), csrf.getHeaderName()), request.getHeader(BrowserRequests.HEADER));
    }

    @GetMapping("/session")
    ApiSuccess<Session> session(HttpServletRequest request) {
        var state = sessions.anonymous(request)
                ? new Session(false, null)
                : new Session(true, Account.from(sessions.current(request)));
        return ApiSuccess.of(state, request.getHeader(BrowserRequests.HEADER));
    }

    @PostMapping("/login")
    ApiSuccess<Session> login(
            @Valid @RequestBody Login login, HttpServletRequest request, HttpServletResponse response) {
        throttle.check(request, response, login.username());
        var user = sessions.login(request, login.username(), login.password());
        return ApiSuccess.of(new Session(true, Account.from(user)), request.getHeader(BrowserRequests.HEADER));
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(HttpServletRequest request) {
        sessions.logout(request);
    }

    @PostMapping("/password/change")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void changePassword(@Valid @RequestBody ChangePassword change, HttpServletRequest request) {
        var current = sessions.current(request);
        accounts.changePassword(current.id(), change.currentPassword(), change.newPassword());
        request.getSession(false).invalidate();
    }
}
