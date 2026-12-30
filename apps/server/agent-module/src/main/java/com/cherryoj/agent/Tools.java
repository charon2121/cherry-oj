package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.contract.States;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.dialect.Dialects;
import java.io.IOException;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.Predicate;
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

    public record Input(Scope scope, JsonNode args, String baseline, String actionId, Runnable guard) {
        public Input(Scope scope, JsonNode args, String baseline, String actionId) {
            this(scope, args, baseline, actionId, () -> {});
        }

        public Input(Scope scope, JsonNode args, String baseline) {
            this(scope, args, baseline, null);
        }

        Input bound(String baseline, String actionId, Runnable guard) {
            return new Input(scope, args, baseline, actionId, guard);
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

    /** 工具的作用与执行方式相互独立。MUTATION 使已核验的业务目标失效，普通对话写入不属于此类。 */
    public enum Trait {
        READ,
        MUTATION,
        WORK,
        RELEASE,
        DELEGATE
    }

    @FunctionalInterface
    public interface Probe {
        boolean usable(Predicate<String> allowed, String problemId, boolean readableReceipt);
    }

    public record Policy(Set<Trait> traits, Predicate<Bot> access, Function<JsonNode, String> partition, Probe probe) {
        public Policy {
            traits = Set.copyOf(traits);
            if (traits.contains(Trait.READ) && (traits.contains(Trait.MUTATION) || traits.contains(Trait.DELEGATE)))
                throw new IllegalArgumentException("A read cannot mutate a target or delegate a write");
        }

        public static Policy of(Trait... traits) {
            return new Policy(Set.of(traits), bot -> true, args -> null, (allowed, id, receipt) -> false);
        }

        public Policy when(Predicate<Bot> condition) {
            return new Policy(traits, access.and(condition), partition, probe);
        }

        public Policy investigate(Probe probe) {
            if (!readOnly()) throw new IllegalArgumentException("Investigation must be read-only");
            return new Policy(traits, access, partition, probe);
        }

        /** 仅允许同一目标中互不重叠的自主写入接续本批次的基线。空分区始终独立执行。 */
        public Policy batchBy(Function<JsonNode, String> key) {
            if (!mutation() || !traits.contains(Trait.DELEGATE))
                throw new IllegalArgumentException("A batch requires a delegated mutation");
            return new Policy(traits, access, key, probe);
        }

        public String batchKey(JsonNode args) {
            return partition.apply(args);
        }

        public boolean readOnly() {
            return traits.contains(Trait.READ);
        }

        public boolean requiresWork() {
            return traits.contains(Trait.WORK);
        }

        public boolean mutation() {
            return traits.contains(Trait.MUTATION);
        }

        public boolean releaseAllowed() {
            return traits.contains(Trait.RELEASE);
        }
    }

    private static final Policy DEFAULT = Policy.of();

    public record Entry(
            Tool tool,
            BooleanSupplier available,
            AgentModel.Function function,
            Schema schema,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler,
            Policy policy) {
        public Entry(
                Tool tool,
                BooleanSupplier available,
                AgentModel.Function function,
                Schema schema,
                Execution execution,
                Function<Input, String> baseline,
                Function<Input, Outcome> handler) {
            this(tool, available, function, schema, execution, baseline, handler, DEFAULT);
        }
    }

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
            Policy policy,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler,
            Field... fields) {
        addWhen(() -> true, name, label, group, description, approval, policy, execution, baseline, handler, fields);
    }

    /** Bot 可以保留跨部署的授权，当前部署不可用的能力不进入模型请求。 */
    public void addWhen(
            BooleanSupplier available,
            String name,
            String label,
            String group,
            String description,
            boolean approval,
            Policy policy,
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
                policy,
                execution,
                baseline,
                handler);
    }

    /** 嵌套参数从契约生成，向模型提供和在服务端校验的必须是同一个 schema。 */
    public void register(
            Tool tool,
            JsonNode parameters,
            BooleanSupplier available,
            Policy policy,
            Execution execution,
            Function<Input, String> baseline,
            Function<Input, Outcome> handler) {
        var name = tool.name();
        if (!tool.approval() && (policy.mutation() || policy.traits().contains(Trait.DELEGATE)))
            throw new IllegalArgumentException("Missing approval policy for " + name);
        var entry = new Entry(
                tool,
                available,
                new AgentModel.Function(name, tool.description(), parameters),
                schemas.getSchema(parameters),
                execution,
                baseline,
                handler,
                policy);
        if (!name.matches("^[a-z][a-z0-9_]{0,63}$") || entries.putIfAbsent(name, entry) != null)
            throw new IllegalArgumentException("Invalid tool registration: " + name);
    }

    public static JsonNode workParameters(ObjectMapper json) {
        try (var stream = Tools.class.getResourceAsStream("/agent-work.generated.json")) {
            if (stream == null) throw new IllegalStateException("Missing work tool schemas");
            return json.readTree(stream);
        } catch (IOException error) {
            throw new IllegalStateException("Cannot read work tool schemas", error);
        }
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

    List<String> mutations() {
        return entries.keySet().stream().filter(name -> policy(name).mutation()).toList();
    }

    Policy policy(String name) {
        var entry = entries.get(name);
        return entry == null ? DEFAULT : entry.policy();
    }

    boolean needsWork(Bot bot) {
        return bot.tools().stream().anyMatch(name -> policy(name).requiresWork() && allowed(bot, name));
    }

    boolean canInvestigate(Bot bot, String name, String problemId, boolean readableReceipt) {
        return allowed(bot, name)
                && policy(name).probe().usable(grant -> allowed(bot, grant), problemId, readableReceipt);
    }

    boolean requiresApproval(Bot bot, Entry entry) {
        return entry.tool().approval()
                && (bot.autonomy() != States.AgentAutonomy.AUTONOMOUS
                        || !entry.policy().traits().contains(Trait.DELEGATE));
    }

    private boolean permitted(Bot bot, Entry entry) {
        return (bot.autonomy() != States.AgentAutonomy.ADVISOR || !entry.tool().approval())
                && entry.policy().access().test(bot);
    }

    private boolean allowed(Bot bot, Entry entry) {
        return bot.tools().contains(entry.tool().name())
                && permitted(bot, entry)
                && entry.available().getAsBoolean();
    }

    public boolean allowed(Bot bot, String name) {
        var entry = entries.get(name);
        return entry != null && allowed(bot, entry);
    }

    // 保留不可用的原因，避免把当前工作阶段和部署环境误判为授权不足。
    Map<String, List<String>> capabilityGroups(Bot bot, Set<String> offered, boolean coordinating) {
        var groups = new LinkedHashMap<String, List<String>>();
        for (var entry : entries.values()) {
            String name = entry.tool().name();
            String reason;
            if (!bot.tools().contains(name)) reason = "notGranted";
            else if (!entry.available().getAsBoolean()) reason = "environmentUnavailable";
            else if (!permitted(bot, entry)) reason = "policyBlocked";
            else if (!coordinating && !offered.contains(name)) reason = "phaseBlocked";
            else if (requiresApproval(bot, entry)) reason = "requiresApproval";
            else reason = "available";
            groups.computeIfAbsent(reason, k -> new ArrayList<>()).add(name);
        }
        return groups;
    }

    public Entry authorize(Bot bot, String name) {
        var entry = entries.get(name);
        if (entry == null || !allowed(bot, entry)) throw invalid("此 Bot 未获准使用该工具，或当前环境不可用。");
        return entry;
    }

    public Input parse(Entry entry, Scope scope, String arguments) {
        return new Input(scope, parse(entry.schema(), arguments), null);
    }

    JsonNode parse(Schema schema, String arguments) {
        try {
            var args = json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(arguments);
            if (args != null && schema.validate(args).isEmpty()) return args;
        } catch (JacksonException ignored) {
            /* 不向外暴露解析器中的参数原文。 */
        }
        throw invalid("工具参数不符合定义，请检查字段和长度。");
    }
}
