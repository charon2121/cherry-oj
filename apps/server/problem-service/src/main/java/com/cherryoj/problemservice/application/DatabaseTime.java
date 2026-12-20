package com.cherryoj.problemservice.application;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/** 写入前对齐 UTC DATETIME(6)，使返回值与数据库回读的时间一致。 */
final class DatabaseTime {
    private DatabaseTime() {}

    static LocalDateTime utcMicros(Clock clock) {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }
}
