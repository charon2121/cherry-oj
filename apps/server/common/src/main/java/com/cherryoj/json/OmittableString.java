package com.cherryoj.json;

import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.deser.jdk.StringDeserializer;

/** record 构造参数允许省略但不接受 JSON null。Nulls.FAIL 会把省略也当成错误。 */
public final class OmittableString extends StringDeserializer {
    @Override
    public Object getAbsentValue(DeserializationContext context) {
        return null;
    }

    @Override
    public Object getNullValue(DeserializationContext context) {
        return context.reportInputMismatch(this, "Expected a string, not null");
    }
}
