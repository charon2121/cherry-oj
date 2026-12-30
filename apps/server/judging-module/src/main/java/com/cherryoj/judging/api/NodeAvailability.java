package com.cherryoj.judging.api;

/** 节点注册、离线恢复或释放派发租约。只通知复核，不承诺已取得容量。 */
public record NodeAvailability(String nodeId) {}
