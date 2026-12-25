package com.cherryoj.account.application;

import com.cherryoj.account.domain.LoginSession;
import com.cherryoj.account.domain.UserAccount;
import com.cherryoj.account.domain.UserRole;
import com.cherryoj.account.domain.UserStatus;
import java.time.LocalDateTime;

public record UserView(
        String id,
        String username,
        UserRole role,
        UserStatus status,
        boolean passwordChangeRequired,
        LocalDateTime createdAt,
        LocalDateTime updatedAt,
        long rowVersion) {

    public static UserView from(UserAccount account) {
        return new UserView(
                account.id(),
                account.username(),
                account.role(),
                account.status(),
                account.passwordChangeRequired(),
                account.createdAt(),
                account.updatedAt(),
                account.rowVersion());
    }

    public static UserView from(LoginSession session) {
        return new UserView(
                session.userId(),
                session.username(),
                session.role(),
                session.status(),
                session.passwordChangeRequired(),
                session.userCreatedAt(),
                session.userUpdatedAt(),
                session.userRowVersion());
    }
}
