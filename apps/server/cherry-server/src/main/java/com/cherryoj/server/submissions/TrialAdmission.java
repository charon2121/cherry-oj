package com.cherryoj.server.submissions;

import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.trial.CustomRunProperties;
import com.cherryoj.submission.api.SubmissionException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.function.LongFunction;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;

/** 浏览器与后台工具按同一个人共享已有的自测并发限制。 */
public record TrialAdmission(StringRedisTemplate redis) {
    private static final RedisScript<Long> RELEASE = RedisScript.of(
            "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", Long.class);

    public <T> T run(String user, LongFunction<T> execute) {
        String key = "cherry:server:custom-run:{" + user + "}:active";
        String owner = UUID.randomUUID().toString();
        long deadline = System.currentTimeMillis() + CustomRunProperties.DEADLINE.toMillis();
        if (!Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(key, owner, Duration.ofSeconds(215))))
            throw new SubmissionException(FailureKind.BUSY, "RUN_BUSY", "已有一份代码正在运行。");
        try {
            return execute.apply(deadline);
        } finally {
            try {
                redis.execute(RELEASE, List.of(key), owner);
            } catch (org.springframework.dao.DataAccessException unavailable) {
                org.slf4j.LoggerFactory.getLogger(getClass()).warn("custom.run.lease.release.failed");
            }
        }
    }
}
