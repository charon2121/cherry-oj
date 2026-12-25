package com.cherryoj.contract;

import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.dialect.Dialects;
import java.io.IOException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 从打包的 Draft-07 契约加载独立定义。只使用本地 definitions，不加载根对象的其他接口。 */
public final class ContractDefinition {
    private final Schema schema;

    public ContractDefinition(String resource, String name) {
        try (var input = ContractDefinition.class.getResourceAsStream(resource)) {
            if (input == null) throw new IllegalStateException("Missing contract resource: " + resource);
            var json = JsonMapper.shared();
            var local = json.createObjectNode().put("$ref", "#/definitions/" + name);
            var definitions = json.readTree(input).required("definitions");
            definitions.required(name);
            local.set("definitions", definitions);
            schema = SchemaRegistry.withDefaultDialect(Dialects.getDraft7()).getSchema(local);
        } catch (IOException error) {
            throw new IllegalStateException("Cannot load " + resource, error);
        }
    }

    public boolean matches(JsonNode value) {
        return value != null && schema.validate(value).isEmpty();
    }
}
