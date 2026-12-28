package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.contract.States;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.dialect.Dialects;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class Tools {
    public record Scope(String owner, Bot bot, Work run) {
        public String conversationId() {
            return run.conversationId();
        }
    }

    public record Input(Scope scope, JsonNode args, String baseline, String actionId) {
        public Input(Scope scope, JsonNode args, String baseline) {
            this(scope, args, baseline, null);
        }

        Input bound(String baseline, String actionId) {
            return new Input(scope, args, baseline, actionId);
        }

        public String text(String key) {
            return args.required(key).asString();
        }

        public String owner() {
            return scope.owner();
        }
    }

    public record Outcome(
            String summary, String result, String problemId, String jobId, boolean waiting, boolean failed) {
        public Outcome(String summary, String result, String problemId, String jobId, boolean waiting) {
            this(summary, result, problemId, jobId, waiting, false);
        }

        public static Outcome done(String summary, String result) {
            return new Outcome(summary, result, null, null, false);
        }
    }

    public enum Execution {
        // 短操作与 Agent 回执共用事务。外部执行不能占用会话锁，执行结果未知时也不能盲目重试。
        ATOMIC,
        EXTERNAL
    }

    public record Entry(
            Tool tool,
            BooleanSupplier available,
            AgentModel.Function function,
            Schema schema,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler) {}

    public record Field(String name, String description, int maxLength, List<String> choices) {}

    public static Field field(String name, String description, int max) {
        return new Field(name, description, max, List.of());
    }

    public static Field id(String name) {
        return field(name, "UUID", 36);
    }

    public static Field choice(String name, String description, String... values) {
        return new Field(name, description, 0, List.of(values));
    }

    public static Field choice(String name, String description, Enum<?>[] values) {
        return new Field(
                name, description, 0, Arrays.stream(values).map(Enum::name).toList());
    }

    public interface Provider {
        void register(Tools tools);
    }

    private final ObjectMapper json;
    private final Map<String, Entry> entries = new LinkedHashMap<>();
    private final SchemaRegistry schemas = SchemaRegistry.withDefaultDialect(Dialects.getDraft7());

    public Tools(ObjectMapper json, List<Provider> providers) {
        this.json = json;
        for (var provider : providers) provider.register(this);
    }

    public void add(
            String name,
            String label,
            String group,
            String description,
            boolean approval,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler,
            Field... fields) {
        addWhen(() -> true, name, label, group, description, approval, execution, baseline, handler, fields);
    }

    /** Bot 可以保留跨部署的授权，当前部署不可用的能力不进入模型请求。 */
    public void addWhen(
            BooleanSupplier available,
            String name,
            String label,
            String group,
            String description,
            boolean approval,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler,
            Field... fields) {
        var parameters = json.createObjectNode().put("type", "object").put("additionalProperties", false);
        var properties = parameters.putObject("properties");
        var required = parameters.putArray("required");
        for (var field : fields) {
            var property =
                    properties.putObject(field.name()).put("type", "string").put("description", field.description());
            if (field.maxLength() > 0) property.put("maxLength", field.maxLength());
            if (field.name().equals("languageId")) property.put("pattern", States.LANGUAGE_ID_PATTERN);
            else if (field.name().endsWith("Id")) property.put("pattern", States.UUID_PATTERN);
            if (!field.choices().isEmpty()) property.set("enum", json.valueToTree(field.choices()));
            required.add(field.name());
        }
        register(
                new Tool(name, label, group, description, approval),
                parameters,
                available,
                execution,
                baseline,
                handler);
    }

    /** 嵌套参数从契约生成，向模型提供和在服务端校验的必须是同一个 schema。 */
    public void register(
            Tool tool,
            JsonNode parameters,
            BooleanSupplier available,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler) {
        var name = tool.name();
        var entry = new Entry(
                tool,
                available,
                new AgentModel.Function(name, tool.description(), parameters),
                schemas.getSchema(parameters),
                execution,
                baseline,
                handler);
        if (!name.matches("^[a-z][a-z0-9_]{0,63}$") || entries.putIfAbsent(name, entry) != null)
            throw new IllegalArgumentException("Invalid tool registration: " + name);
    }

    public List<Tool> catalog() {
        return entries.values().stream()
                .map(entry -> {
                    var t = entry.tool();
                    return entry.available().getAsBoolean()
                            ? t
                            : new Tool(t.name(), t.label(), t.group(), "当前环境不可用。" + t.description(), t.approval());
                })
                .toList();
    }

    public boolean known(String name) {
        return entries.containsKey(name);
    }

    public List<AgentModel.Function> functions(Bot bot) {
        return bot.tools().stream()
                .map(entries::get)
                .filter(Objects::nonNull)
                .filter(entry -> allowed(bot, entry))
                .map(Entry::function)
                .toList();
    }

    // 默认保持审批。只允许明确列出的业务写操作由管理员预先授权。
    private static final Set<String> DELEGATABLE = Set.of(
            "memory_save",
            "reminder_create",
            "event_subscribe",
            "problem_create",
            "problem_update",
            "problem_update_public",
            "problem_revert",
            "testdata_edit",
            "testdata_generate",
            "code_run",
            "authoring_build");

    boolean requiresApproval(Bot bot, Entry entry) {
        return entry.tool().approval()
                && (bot.autonomy() != States.AgentAutonomy.AUTONOMOUS
                        || !DELEGATABLE.contains(entry.tool().name()));
    }

    private boolean allowed(Bot bot, Entry entry) {
        var tool = entry.tool();
        if (bot.autonomy() == States.AgentAutonomy.ADVISOR && tool.approval()) return false;
        if (tool.name().equals("problem_update_public") || tool.name().equals("problem_revert")) {
            if (bot.scope() != States.AgentScope.ALL || !bot.tools().contains("problem_update_public")) return false;
        }
        return bot.tools().contains(entry.tool().name())
                && entry.available().getAsBoolean()
                && (bot.memoryEnabled() || !entry.tool().name().startsWith("memory_"));
    }

    boolean allowed(Bot bot, String name) {
        var entry = entries.get(name);
        return entry != null && allowed(bot, entry);
    }

    public Entry authorize(Bot bot, String name) {
        var entry = entries.get(name);
        if (entry == null || !allowed(bot, entry)) throw invalid("此 Bot 未获准使用该工具，或当前环境不可用。");
        return entry;
    }

    public Input parse(Entry entry, Scope scope, String arguments) {
        try {
            var args = json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(arguments);
            if (args != null && entry.schema().validate(args).isEmpty()) return new Input(scope, args, null);
        } catch (JacksonException ignored) {
            /* 不向外暴露解析器中的参数原文。 */
        }
        throw invalid("工具参数不符合定义，请检查字段和长度。");
    }
}
