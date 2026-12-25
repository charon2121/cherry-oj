package com.cherryoj.userservice.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.account.application.AuditService;
import com.cherryoj.account.application.AuthenticationService;
import com.cherryoj.account.application.UserAdministrationService;
import com.cherryoj.account.config.AuthProperties;
import com.cherryoj.account.domain.AuthenticationFailedException;
import com.cherryoj.account.domain.IdentityConflictException;
import com.cherryoj.account.domain.SessionInvalidException;
import com.cherryoj.account.domain.UserStatus;
import com.cherryoj.account.domain.UsernamePolicy;
import com.cherryoj.account.persistence.LoginSessionMapper;
import com.cherryoj.account.persistence.UserAccountMapper;
import com.cherryoj.account.security.PasswordService;
import com.cherryoj.account.security.SessionIdCodec;
import com.cherryoj.persistence.UuidV7;
import com.cherryoj.server.CherryServer;
import com.github.dockerjava.api.model.LogConfig;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@org.springframework.test.context.ActiveProfiles("test")
@DirtiesContext
@SpringBootTest(
        classes = CherryServer.class,
        properties = {
            "cherry.auth.mode=test",
            "spring.main.web-application-type=none",
            "management.endpoint.health.validate-group-membership=false"
        })
@Testcontainers(disabledWithoutDocker = true)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class UserPersistenceIntegrationTests {

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4")
            .withDatabaseName("cherry_oj_user")
            .withUsername("cherry")
            .withPassword("test-password")
            .withCreateContainerCmdModifier(command -> command.getHostConfig()
                    .withMemory(1024L << 20)
                    .withMemorySwap(1024L << 20)
                    .withNanoCPUs(1_000_000_000L)
                    .withPidsLimit(256L)
                    .withLogConfig(
                            new LogConfig(LogConfig.LoggingType.LOCAL, Map.of("max-size", "1m", "max-file", "2"))));

    @DynamicPropertySource
    static void mysqlProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    UserAdministrationService users;

    @Autowired
    UserAccountMapper accounts;

    @Autowired
    LoginSessionMapper sessions;

    @Autowired
    UsernamePolicy usernames;

    @Autowired
    PasswordService passwords;

    @Autowired
    SessionIdCodec sessionIds;

    @Autowired
    AuditService audit;

    @Autowired
    UuidV7 uuidV7;

    @Autowired
    AuthProperties properties;

    @Autowired
    Clock clock;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Test
    @Order(1)
    void flywayAndMappersPreserveAccountInvariants() {
        var admin = users.bootstrapAdmin("admin01", "Admin-Initial-7!Secret");
        var created = users.createUser(admin.id(), "Learner01");

        assertThat(created.user().role().name()).isEqualTo("USER");
        assertThat(created.user().passwordChangeRequired()).isTrue();
        assertThat(created.temporaryPassword()).hasSize(24);
        assertThat(accounts.findById(created.user().id()).passwordHash()).startsWith("{argon2}");
        assertThat(users.listUsers(1, 20).totalElements()).isEqualTo(2);

        var disabled = users.updateStatus(
                admin.id(),
                created.user().id(),
                UserStatus.DISABLED,
                created.user().rowVersion());
        assertThat(disabled.status()).isEqualTo(UserStatus.DISABLED);
        var reset = users.resetPassword(admin.id(), created.user().id(), disabled.rowVersion());
        assertThat(reset.user().passwordChangeRequired()).isTrue();
        assertThat(reset.user().rowVersion()).isGreaterThan(disabled.rowVersion());

        assertThatThrownBy(() -> users.createUser(admin.id(), "learner01"))
                .isInstanceOf(IdentityConflictException.class);
        assertThatThrownBy(() -> users.bootstrapAdmin("admin02", "Another-Admin-7!Secret"))
                .isInstanceOf(IdentityConflictException.class);
    }

    @Test
    @Order(2)
    void failedLoginBackoffSurvivesTheGenericAuthenticationException() {
        var created = users.createUser(null, "LockedLearner");
        var authentication = new AuthenticationService(
                accounts,
                sessions,
                usernames,
                passwords,
                sessionIds,
                audit,
                uuidV7,
                properties,
                clock,
                transactionManager);

        for (int attempt = 0; attempt < 5; attempt++) {
            assertThatThrownBy(() -> authentication.authenticate("LockedLearner", "Wrong-Password-42!"))
                    .isInstanceOf(AuthenticationFailedException.class);
        }

        var locked = accounts.findById(created.user().id());
        assertThat(locked.failedLoginCount()).isEqualTo(5);
        assertThat(locked.lockedUntil()).isNotNull();
    }

    @Test
    @Order(3)
    void sessionActivityNeverExtendsTheAbsoluteDeadline() {
        var created = users.createUser(null, "SessionLearner");
        String sessionId = sessionIds.generate();
        byte[] digest = sessionIds.digest(sessionId);
        LocalDateTime now =
                LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        LocalDateTime absolute = now.plusDays(30);
        sessions.insert(uuidV7.next().toString(), created.user().id(), digest, 0, now, absolute);

        LocalDateTime lastUsed = now.plusDays(15);
        var initial = sessions.findActiveByHash(digest, lastUsed);
        assertThat(initial).isNotNull();
        assertThat(sessions.touch(initial.sessionId(), lastUsed)).isEqualTo(1);
        var fixed = sessions.findActiveByHash(digest, now.plusDays(29));
        assertThat(fixed.absoluteExpiresAt()).isEqualTo(absolute);
        assertThat(sessions.findActiveByHash(digest, absolute)).isNull();
    }

    @Test
    @Order(4)
    void authenticatedDeadlineSurvivesMysqlRoundTripAtNanosecondPrecision() {
        var created = users.createUser(null, "PrecisionLearner");
        LocalDateTime createdAt = accounts.findById(created.user().id()).createdAt();
        // Follow the persisted account's clock instead of a calendar date that eventually becomes its past.
        Instant second = createdAt
                .toInstant(ZoneOffset.UTC)
                .truncatedTo(ChronoUnit.SECONDS)
                .plusSeconds(1);
        for (int inputNs : new int[] {123456789, 999999999, 123456000, 0}) {
            Instant instant = second.plusNanos(inputNs);
            // Advance whole seconds so MySQL rounding of 999999999 ns cannot put the next login in the past.
            second = second.plusSeconds(1);
            assertThat(instant).isAfter(createdAt.toInstant(ZoneOffset.UTC));
            var authentication = authenticationAt(instant);
            // Exercise real authentication and persistence; never pre-truncate the clock or insert a session here.
            var issued = authentication.authenticate(created.user().username(), created.temporaryPassword());
            assertThat(accounts.findById(created.user().id()).updatedAt()).isAfterOrEqualTo(createdAt);
            var validated = authentication.validate(issued.sessionId());

            assertThat(validated.sessionExpiresAt())
                    .as("validate fraction ns=%s", inputNs)
                    .isEqualTo(issued.sessionExpiresAt());
            assertThat(validated.user().id()).isEqualTo(created.user().id());
            assertThat(issued.sessionExpiresAt()).isBeforeOrEqualTo(instant.plus(properties.sessionAbsoluteTimeout()));

            Instant deadline = issued.sessionExpiresAt();
            assertThat(authenticationAt(deadline.minusNanos(1000))
                            .validate(issued.sessionId())
                            .sessionExpiresAt())
                    .isEqualTo(issued.sessionExpiresAt());
            assertThatThrownBy(() -> authenticationAt(deadline).validate(issued.sessionId()))
                    .isInstanceOf(SessionInvalidException.class);
            new TransactionTemplate(transactionManager)
                    .executeWithoutResult(ignored -> authentication.revoke(issued.sessionId()));
            assertThatThrownBy(() -> authentication.validate(issued.sessionId()))
                    .isInstanceOf(SessionInvalidException.class);
            assertThatThrownBy(() -> authentication.revoke(issued.sessionId()))
                    .isInstanceOf(SessionInvalidException.class);
        }
    }

    private AuthenticationService authenticationAt(Instant instant) {
        return new AuthenticationService(
                accounts,
                sessions,
                usernames,
                passwords,
                sessionIds,
                audit,
                uuidV7,
                properties,
                Clock.fixed(instant, ZoneOffset.UTC),
                transactionManager);
    }
}
