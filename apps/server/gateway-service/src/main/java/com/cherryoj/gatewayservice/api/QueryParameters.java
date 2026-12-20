package com.cherryoj.gatewayservice.api;

import java.net.URI;
import java.util.HashMap;
import java.util.Map;
import org.springframework.web.util.UriBuilder;

/** 每个值单独作为 URI 模板变量展开，保留重复参数，避免 + 变成空格或花括号被当作模板。 */
public final class QueryParameters {
    private final UriBuilder builder;
    private final Map<String, Object> values = new HashMap<>();

    public QueryParameters(UriBuilder builder) {
        this.builder = builder;
    }

    public QueryParameters add(String name, Object value) {
        if (value != null) {
            String key = "p" + values.size();
            builder.queryParam(name, "{" + key + "}");
            values.put(key, value);
        }
        return this;
    }

    public URI build() {
        return builder.build(values);
    }
}
