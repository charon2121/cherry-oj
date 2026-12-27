package com.cherryoj.server.web;

import com.cherryoj.account.application.AuthenticationService;
import com.cherryoj.account.application.UserView;
import com.cherryoj.account.domain.SessionInvalidException;
import com.cherryoj.account.domain.UserRole;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.time.Clock;
import java.time.Duration;
import java.util.Collections;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

@Component
final class BrowserSessions implements HandlerInterceptor {
    private static final String LOGIN = BrowserSessions.class.getName() + ".login";
    static final String ADMIN = "cherry.authenticatedAdminId";
    private final AuthenticationService accounts;
    private final Clock clock;

    BrowserSessions(AuthenticationService accounts, Clock clock) {
        this.accounts = accounts;
        this.clock = clock;
    }

    UserView login(HttpServletRequest request, String username, String password) {
        var result = accounts.authenticate(username, password);
        var session = request.getSession();
        request.changeSessionId();
        session.setAttribute(LOGIN, result.sessionId());
        session.setMaxInactiveInterval(Math.toIntExact(Math.max(
                1, Duration.between(clock.instant(), result.sessionExpiresAt()).toSeconds())));
        return result.user();
    }

    boolean anonymous(HttpServletRequest request) {
        var session = request.getSession(false);
        return session == null || session.getAttribute(LOGIN) == null;
    }

    UserView current(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null || !(session.getAttribute(LOGIN) instanceof String id)) throw new SessionInvalidException();
        try {
            return accounts.validate(id).user();
        } catch (SessionInvalidException invalid) {
            session.invalidate();
            throw invalid;
        }
    }

    void logout(HttpServletRequest request) {
        var session = request.getSession(false);
        if (session == null) return;
        try {
            if (session.getAttribute(LOGIN) instanceof String id) accounts.revoke(id);
        } catch (SessionInvalidException alreadyRevoked) {
            // 账号禁用或改密已经吊销了该记录，仍清除浏览器会话。
        } finally {
            session.invalidate();
        }
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        var actor = current(request);
        if (actor.passwordChangeRequired())
            throw new BrowserErrors.Rejection(403, "PASSWORD_CHANGE_REQUIRED", "请先修改初始密码。");
        if (actor.role() != UserRole.ADMIN) throw new BrowserErrors.Rejection(403, "FORBIDDEN", "当前身份无权执行此操作。");
        if (handler instanceof HandlerMethod method
                        && (method.getBeanType() == AgentController.class
                                || method.getBeanType() == AdminFilesController.class)
                || !request.getMethod().equals("GET") && !request.getMethod().equals("HEAD")) {
            checkOwner(request, actor);
        }
        request.setAttribute(ADMIN, actor.id());
        return true;
    }

    BooleanSupplier streamAccess(HttpServletRequest request, String owner) {
        var session = request.getSession(false);
        if (session == null || !(session.getAttribute(LOGIN) instanceof String id)) throw new SessionInvalidException();
        return () -> accounts.hasAdministratorSession(id, owner);
    }

    String participant(HttpServletRequest request, boolean requireOwner) {
        var actor = current(request);
        if (requireOwner || request.getHeader("X-Expected-User-Id") != null) checkOwner(request, actor);
        if (actor.passwordChangeRequired())
            throw new BrowserErrors.Rejection(403, "PASSWORD_CHANGE_REQUIRED", "请先修改初始密码。");
        return actor.id();
    }

    private void checkOwner(HttpServletRequest request, UserView actor) {
        var headers = Collections.list(request.getHeaders("X-Expected-User-Id"));
        if (headers.size() != 1 || !isUuid(headers.getFirst())) throw BrowserErrors.malformed();
        if (!headers.getFirst().equalsIgnoreCase(actor.id())) {
            throw new BrowserErrors.Rejection(409, "SESSION_CHANGED", "登录账号已切换，请刷新页面后继续。");
        }
    }

    private boolean isUuid(String value) {
        try {
            return UUID.fromString(value).toString().equalsIgnoreCase(value);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }
}
