package com.cherryoj.account.application;

import com.cherryoj.account.config.AuthProperties;
import com.cherryoj.account.domain.AuthenticationFailedException;
import com.cherryoj.account.domain.IdentityConflictException;
import com.cherryoj.account.domain.IdentityValidationException;
import com.cherryoj.account.domain.LoginSession;
import com.cherryoj.account.domain.SessionInvalidException;
import com.cherryoj.account.domain.UserAccount;
import com.cherryoj.account.domain.UserRole;
import com.cherryoj.account.domain.UserStatus;
import com.cherryoj.account.domain.UsernamePolicy;
import com.cherryoj.account.persistence.LoginSessionMapper;
import com.cherryoj.account.persistence.UserAccountMapper;
import com.cherryoj.account.security.PasswordService;
import com.cherryoj.account.security.SessionIdCodec;
import com.cherryoj.id.UuidV7;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@ConditionalOnProperty(prefix = "cherry.auth", name = "mode", havingValue = "server", matchIfMissing = true)
public class AuthenticationService {

    private static final Duration LOCK_DURATION = Duration.ofMinutes(15);
    private final UserAccountMapper accounts;
    private final LoginSessionMapper sessions;
    private final UsernamePolicy usernames;
    private final PasswordService passwords;
    private final SessionIdCodec sessionIds;
    private final AuditService audit;
    private final UuidV7 uuidV7;
    private final AuthProperties properties;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public AuthenticationService(
            UserAccountMapper accounts,
            LoginSessionMapper sessions,
            UsernamePolicy usernames,
            PasswordService passwords,
            SessionIdCodec sessionIds,
            AuditService audit,
            UuidV7 uuidV7,
            AuthProperties properties,
            Clock clock,
            PlatformTransactionManager transactionManager) {
        this.accounts = accounts;
        this.sessions = sessions;
        this.usernames = usernames;
        this.passwords = passwords;
        this.sessionIds = sessionIds;
        this.audit = audit;
        this.uuidV7 = uuidV7;
        this.properties = properties;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public AuthenticationResult authenticate(String username, String password) {
        String normalized;
        try {
            normalized = usernames.normalize(username);
        } catch (IdentityValidationException error) {
            passwords.burnUnknownPassword(password);
            transactions.executeWithoutResult(ignored -> audit.record(null, null, "LOGIN_FAILED", username));
            throw new AuthenticationFailedException();
        }
        // 在事务外无锁读取并完成慢密码哈希校验，避免并发登录把 InnoDB 行锁和连接池占满。
        UserAccount snapshot = accounts.findByNormalizedUsername(normalized);
        if (snapshot == null) {
            passwords.burnUnknownPassword(password);
            transactions.executeWithoutResult(ignored -> audit.record(null, null, "LOGIN_FAILED", normalized));
            throw new AuthenticationFailedException();
        }
        boolean passwordMatches = passwords.matches(password, snapshot.passwordHash());
        AuthenticationResult result = transactions.execute(
                ignored -> finalizeAuthentication(normalized, snapshot.passwordHash(), passwordMatches));
        if (result == null) {
            throw new AuthenticationFailedException();
        }
        return result;
    }

    private AuthenticationResult finalizeAuthentication(
            String normalized, String verifiedHash, boolean passwordMatches) {
        UserAccount account = accounts.findByNormalizedUsernameForUpdate(normalized);
        if (account == null) {
            audit.record(null, null, "LOGIN_FAILED", normalized);
            return null;
        }
        // 慢哈希期间若密码已被并发修改，拒绝本次校验结果，防止用旧哈希签发会话或误记失败。
        boolean effectiveMatch = passwordMatches && verifiedHash.equals(account.passwordHash());
        LocalDateTime now = now();
        if (!effectiveMatch || account.status() != UserStatus.ACTIVE || account.isLockedAt(now)) {
            if (!effectiveMatch && account.status() == UserStatus.ACTIVE && !account.isLockedAt(now)) {
                accounts.recordLoginFailure(account.id(), now, now.plus(LOCK_DURATION));
            }
            audit.record(null, account.id(), "LOGIN_FAILED");
            return null;
        }

        accounts.recordLoginSuccess(account.id(), now);
        String sessionId = sessionIds.generate();
        // MySQL DATETIME(6) must preserve the exact deadline returned to the gateway.
        // Truncate before both persistence and the response so rounding cannot extend the session.
        LocalDateTime absoluteExpiresAt =
                now.plus(properties.sessionAbsoluteTimeout()).truncatedTo(ChronoUnit.MICROS);
        sessions.insert(
                uuidV7.next().toString(),
                account.id(),
                sessionIds.digest(sessionId),
                account.sessionVersion(),
                now,
                absoluteExpiresAt);
        audit.record(account.id(), account.id(), "LOGIN_SUCCEEDED");
        // 登录成功会更新行版本和更新时间，返回本事务已写入的账号快照。
        var loggedIn = UserView.from(accounts.findById(account.id()));
        return new AuthenticationResult(sessionId, loggedIn, instant(absoluteExpiresAt));
    }

    @Transactional
    public SessionValidation validate(String sessionId) {
        LocalDateTime now = now();
        LoginSession session = sessions.findActiveByHash(sessionIds.digest(sessionId), now);
        if (session == null) {
            throw new SessionInvalidException();
        }
        sessions.touch(session.sessionId(), now);
        return new SessionValidation(UserView.from(session), instant(session.absoluteExpiresAt()));
    }

    /** 推送时只复核，不靠后台事件延长登录会话。 */
    public boolean hasAdministratorSession(String sessionId, String owner) {
        var session = sessions.findActiveByHash(sessionIds.digest(sessionId), now());
        if (session == null) return false;
        var actor = UserView.from(session);
        return owner.equals(actor.id()) && actor.role() == UserRole.ADMIN && !actor.passwordChangeRequired();
    }

    @Transactional
    public void revoke(String sessionId) {
        LocalDateTime now = now();
        if (sessions.findActiveByHash(sessionIds.digest(sessionId), now) == null) {
            throw new SessionInvalidException();
        }
        sessions.revokeCurrent(sessionIds.digest(sessionId), now, "LOGOUT");
    }

    public void changePassword(String userId, String currentPassword, String newPassword) {
        // 先无锁完成旧密码校验与新密码慢哈希，仅在最终写库与吊销会话时短暂持行锁。
        UserAccount snapshot = accounts.findById(userId);
        if (snapshot == null
                || snapshot.status() != UserStatus.ACTIVE
                || !passwords.matches(currentPassword, snapshot.passwordHash())) {
            throw new AuthenticationFailedException();
        }
        passwords.validateNewPassword(newPassword, snapshot.usernameNormalized());
        String passwordHash = passwords.encode(newPassword);
        transactions.executeWithoutResult(ignored -> {
            UserAccount account = accounts.findByIdForUpdate(userId);
            if (account == null || account.status() != UserStatus.ACTIVE) {
                throw new AuthenticationFailedException();
            }
            if (account.rowVersion() != snapshot.rowVersion()) {
                throw new IdentityConflictException("USER_VERSION_CONFLICT", "账号状态已变化，请重试");
            }
            LocalDateTime now = now();
            if (accounts.updatePassword(account.id(), passwordHash, false, now, account.rowVersion()) != 1) {
                throw new IdentityConflictException("USER_VERSION_CONFLICT", "账号状态已变化，请重试");
            }
            sessions.revokeAll(account.id(), now, "PASSWORD_CHANGED");
            audit.record(account.id(), account.id(), "PASSWORD_CHANGED");
        });
    }

    private static Instant instant(LocalDateTime utc) {
        return utc.toInstant(ZoneOffset.UTC);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }
}
