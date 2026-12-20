package com.cherryoj.submissionservice.judging;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.util.StdConverter;

/** 禁止 Jackson 把 64 位十进制数转换为看似合法的指纹。服务入口统一拒绝缺失和非字符串值。 */
final class TestDataDigestReader extends StdConverter<JsonNode, String> {
    @Override
    public String convert(JsonNode value) {
        return value.stringValue(null);
    }
}
