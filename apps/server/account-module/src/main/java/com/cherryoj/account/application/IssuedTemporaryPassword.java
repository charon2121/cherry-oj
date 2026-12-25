package com.cherryoj.account.application;

public record IssuedTemporaryPassword(UserView user, String temporaryPassword) {}
