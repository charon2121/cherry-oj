package com.cherryoj.gatewayservice.api;

import com.cherryoj.contract.ProblemTextLimits;

public record CursorPagination(String nextCursor, boolean hasMore) implements ApiPagination {

    public CursorPagination {
        if (nextCursor != null && (nextCursor.isBlank() || nextCursor.length() > ProblemTextLimits.MAX_CURSOR_LENGTH)) {
            throw new IllegalArgumentException("Invalid nextCursor length");
        }
    }

    @Override
    public String kind() {
        return "cursor";
    }
}
