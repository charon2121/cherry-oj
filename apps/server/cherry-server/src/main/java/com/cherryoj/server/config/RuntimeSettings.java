package com.cherryoj.server.config;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.util.HashMap;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.convert.DurationStyle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.util.unit.DataSize;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 直接运行 Compose 不经过开发脚本。在初始化数据库、创建消费者前按同一契约核对生效值。 */
@Configuration(proxyBeanMethods = false)
public class RuntimeSettings {
    @Bean
    static BeanFactoryPostProcessor checkServerSettings(Environment environment) {
        return factory -> {
            try (var input = new ClassPathResource("contracts/runtime-config.schema.json").getInputStream()) {
                validate(environment, JsonMapper.shared().readTree(input));
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
        };
    }

    private static void validate(Environment env, JsonNode schema) {
        var sizes = new HashMap<String, Long>();
        var fields = schema.at("/properties/server/properties");
        for (var field : fields.properties()) {
            var key = field.getKey();
            var spec = field.getValue();
            if (!spec.has("x-spring-property")) continue;
            var value =
                    env.getRequiredProperty(spec.required("x-spring-property").asString());
            if (spec.has("x-maxBytes")) {
                long max = spec.required("x-maxBytes").longValue();
                var pattern = schema.at("/$defs/size/pattern").asString();
                sizes.put(key, size(key, value, pattern, max));
            } else if (spec.has("x-maxSeconds")) {
                long max = spec.required("x-maxSeconds").longValue();
                var pattern = schema.at("/$defs/duration/pattern").asString();
                // 只有环境参数限制输入单位。Spring 测试和代码直接给定的时长也必须满足同一预算。
                if (env.containsProperty(key) && (value.length() > 11 || !value.matches(pattern)))
                    throw new IllegalArgumentException(key + " 须为正整数并带 s、m 或 h 单位");
                var duration = DurationStyle.detectAndParse(value);
                if (duration.isNegative() || duration.isZero() || duration.compareTo(Duration.ofSeconds(max)) > 0)
                    throw new IllegalArgumentException(key + " 须为正值且不超过 " + max + " 秒");
            } else if (spec.required("type").asString().equals("integer")) {
                int min = spec.required("minimum").intValue();
                int max = spec.required("maximum").intValue();
                long n = value.matches("[1-9][0-9]{0,9}") ? Long.parseLong(value) : 0;
                if (n < min || n > max) throw new IllegalArgumentException(key + " 须为 " + min + " 到 " + max + " 之间的整数");
            } else if (!value.equals("true") && !value.equals("false")) {
                throw new IllegalArgumentException(key + " 须为 true 或 false");
            }
        }
        if (sizes.get("CHERRY_TEST_DATA_MAX_REQUEST_SIZE") <= sizes.get("CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE"))
            throw new IllegalArgumentException(
                    "CHERRY_TEST_DATA_MAX_REQUEST_SIZE 须大于 CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE");
        if (sizes.get("CHERRY_TEST_DATA_MAX_ENTRY_SIZE") > sizes.get("CHERRY_TEST_DATA_MAX_EXPANDED_SIZE"))
            throw new IllegalArgumentException(
                    "CHERRY_TEST_DATA_MAX_ENTRY_SIZE 不得超过 CHERRY_TEST_DATA_MAX_EXPANDED_SIZE");
    }

    private static long size(String key, String value, String pattern, long max) {
        String message = key + " 须含容量单位且不超过 " + max + " 字节";
        if (value.length() > 12 || !value.matches(pattern)) throw new IllegalArgumentException(message);
        long bytes;
        try {
            bytes = DataSize.parse(value).toBytes();
        } catch (IllegalArgumentException overflow) {
            throw new IllegalArgumentException(message, overflow);
        }
        if (bytes > max) throw new IllegalArgumentException(message);
        return bytes;
    }
}
