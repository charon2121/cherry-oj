package com.cherryoj.error;

/** 模块间按原因处理失败。MALFORMED 表示请求结构有误，INVALID 表示数据不符合业务规则。 */
public enum FailureKind {
    MALFORMED,
    NOT_FOUND,
    CONFLICT,
    TOO_LARGE,
    INVALID,
    BUSY,
    UPSTREAM_FAILURE,
    UNAVAILABLE,
    TIMEOUT
}
