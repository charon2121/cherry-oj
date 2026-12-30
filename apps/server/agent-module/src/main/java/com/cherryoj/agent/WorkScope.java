package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.invalid;

import com.cherryoj.agent.AgentDtos.Message;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.Entry;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentDelivery;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;

/** 由模型解释要求。只比较本次消息、接单目标和待执行参数，不从历史聊天推断授权范围。 */
record WorkScope(AgentStore store, ProblemDelivery delivery) {
    private static final String REVIEW = "请重读本次原话，复核交付目标和语言范围。验收驱动、可作答用 READY，不能用 GENERAL 提前完成。"
            + "languageIds 填用户指定的完整目标编号。辅助程序、示例或基准语言不算交付目标，首次接单可写入计划。"
            + "未指定或修订时不改范围填 null，明确全部可用填 []。无法确认请先询问。";
    private static final Pattern REFERENCE = Pattern.compile(
            "(?<![a-z0-9])" + States.UUID_PATTERN.substring(1, States.UUID_PATTERN.length() - 1) + "(?![a-z0-9])",
            Pattern.CASE_INSENSITIVE);

    List<String> requested(Work run, long seen, JsonNode args, Workspace previous) {
        String goal =
                args.required(previous == null ? "objective" : "requirement").asString();
        var source = input(run, seen);
        var refs = references(source);
        if (refs.size() == 1) {
            var proposed = references(goal);
            if (previous != null
                    && previous.problemId() != null
                    && !refs.contains(previous.problemId())
                    && !Collections.disjoint(refs, proposed))
                throw invalid("补充中的编号与当前已绑定题号不同。更换题目请另开工作，其他资源请说明它与原题的关系。");
            if (proposed.size() == 1 && !refs.equals(proposed))
                throw invalid("本次要求和工作目标的对象编号不一致。请按原话重新核对，不要使用历史记录中的其他编号。");
        }

        // work_update 没有 plan。null 表示沿用，绝不能因补充里出现辅助语言而重推目标。
        var field = args.required("languageIds");
        var ids = field.isNull()
                ? null
                : field.valueStream().map(JsonNode::asString).toList();
        if (previous != null && (ids == null || !ids.isEmpty() && ids.equals(previous.targetLanguageIds())))
            return previous.targetLanguageIds();
        var target = previous == null
                ? AgentDelivery.valueOf(args.required("delivery").asString())
                : previous.delivery();
        if (!source.isBlank() && (target != AgentDelivery.GENERAL || !refs.isEmpty() || ids != null)) {
            String plan =
                    previous == null && refs.size() == 1 ? args.path("plan").asString("") : null;
            checkLanguages(source, goal, plan, target, previous, ids, run.corrections() > 0);
        }
        if (ids != null && ids.isEmpty() && previous != null && previous.problemId() != null)
            return delivery.targets(previous.problemId(), true);
        return ids;
    }

    private void checkLanguages(
            String source,
            String goal,
            String plan,
            AgentDelivery target,
            Workspace previous,
            List<String> ids,
            boolean reviewed) {
        var names = delivery.languageNames();
        var original = mentioned(names, source);
        if (original.isEmpty()) return;
        var shared = mentioned(names, goal);
        shared.retainAll(original);
        if (ids == null || ids.isEmpty()) {
            // 首次接单若指定对象，不能只从目标中省略语言就扩大范围。先在计划中交代辅助语言。
            if (plan != null && (!shared.isEmpty() || !mentioned(names, plan).containsAll(original)))
                throw invalid(REVIEW);
            if (shared.isEmpty()) return;
            boolean implicit = ids == null && (target == AgentDelivery.READY || target == AgentDelivery.PUBLISHED);
            if (implicit || !reviewed) throw invalid(REVIEW);
            return;
        }
        // 尚无对象编号、接单描述也未声明精确子集时，增量要求可能只提到新增项。
        // 完整目标须包含这些语言。绑定到具体对象或已存在的修订时，继续核对原范围。
        if (previous == null && references(source).isEmpty() && shared.isEmpty() && ids.containsAll(original)) return;
        // 不能由模型添加要求和当前范围中均未出现的语言。示例与基准也会提及语言，歧义交给模型复核。
        if (previous != null && previous.targetLanguageIds() != null) original.addAll(previous.targetLanguageIds());
        if (!original.containsAll(ids)) throw invalid(REVIEW);
        if (shared.isEmpty()) return;
        if (Collections.disjoint(shared, ids)) throw invalid(REVIEW);
        if (!reviewed && (target == AgentDelivery.GENERAL || !ids.containsAll(shared))) throw invalid(REVIEW);
    }

    List<String> boundTargets(Workspace workspace, String problem, boolean created) {
        var ids = workspace.targetLanguageIds();
        if (ids != null && !ids.isEmpty()) return ids;
        // 首次绑定才确定缺省范围，此后节点离线也不缩小目标。
        return delivery.targets(problem, created || ids != null);
    }

    private String input(Work run, long seen) {
        return store.db.inputs(run.conversationId(), run.id(), seen).stream()
                .map(Message::text)
                .collect(Collectors.joining("\n"));
    }

    private static Set<String> references(String text) {
        var ids = new HashSet<String>();
        var matcher = REFERENCE.matcher(text);
        while (matcher.find()) ids.add(matcher.group().toLowerCase(Locale.ROOT));
        return ids;
    }

    private static Set<String> mentioned(Map<String, String> names, String text) {
        var ids = new HashSet<String>();
        names.forEach((id, name) -> {
            String label = name.replaceFirst("\\s+[0-9].*$", "");
            // 语言名可紧贴中文，不能匹配其他拉丁单词、复合编号和带 + 或 # 的其他语言。
            var token = Pattern.compile(
                    "(?<![a-z0-9_+#-])(?:" + Pattern.quote(id) + "|" + Pattern.quote(label) + ")(?![a-z0-9_+#-])",
                    Pattern.CASE_INSENSITIVE);
            if (token.matcher(text).find()) ids.add(id);
        });
        return ids;
    }

    Work owner(Work run) {
        if (run.parentId() == null) return run;
        var root = AgentException.require(store.db.run(run.conversationId(), run.rootId()));
        if (!root.active()) throw AgentException.conflict("原工作已结束。");
        return root;
    }

    void requireTarget(Entry entry, Input input) {
        var run = input.scope().run();
        var args = input.args();
        var name = entry.tool().name();
        boolean delegated = run.parentId() != null;
        if (!entry.tool().approval() && (delegated || !name.equals("problem_check"))) return;
        var root = owner(run);
        var ws = root.workspace(store.json);
        if (!entry.tool().approval()
                && (ws == null || ws.problemId() != null || ws.delivery() == AgentDelivery.GENERAL)) return;
        if (ws != null && ws.problemId() != null && name.equals("problem_create")) throw invalid("当前工作已有目标题目，不能另建题目。");
        if (args.has("problemId")) {
            String target = input.text("problemId");
            if (ws != null && ws.problemId() != null) {
                if (!ws.problemId().equals(target)) throw invalid("当前工作已有不同的目标题目，请核对题号。");
            } else checkSource(root, ws, args, target);
        }
        if (ws == null
                || ws.targetLanguageIds() == null
                || ws.targetLanguageIds().isEmpty()) return;
        // 局部修改中的代码隐含指向题目的第一门语言。子任务自身没有工作区，业务层无法据此判断范围。
        if (delegated && name.equals("problem_update")) {
            var draft = nested(input.text("draft"));
            if (draft.has("starterCode") || draft.has("judgeTemplate"))
                throw invalid("子任务修改语言配置须用 problem_set_languages 明确指定目标语言。");
        }
        var plan = switch (name) {
            case "calibration_run" -> nested(input.text("request"));
            case "authoring_build" -> nested(input.text("input"));
            default -> args;
        };
        var targets = ws.targetLanguageIds();
        checkLanguage(targets, plan.path("languageId"));
        checkLanguage(targets, plan.path("answerLanguageId"));
        for (var row : plan.path("languages")) checkLanguage(targets, row.path("languageId"));
    }

    private void checkSource(Work run, Workspace ws, JsonNode args, String target) {
        var sources = ws == null ? null : ws.sourceSequences();
        var texts = sources != null && !sources.isEmpty()
                ? store.db.sourceTexts(run.conversationId(), sources)
                : run.inputSequence() == null ? List.<String>of() : List.of(input(run, run.inputSequence()));
        // 只看已接单的原话和补充，排除普通追问。最近明确指定的题号优先，作业编号不参与比对。
        for (var text : texts) {
            var refs = references(text);
            args.properties().stream()
                    .filter(e -> e.getKey().endsWith("Id") && !e.getKey().equals("problemId"))
                    .forEach(e -> refs.remove(e.getValue().asString("")));
            if (refs.isEmpty()) continue;
            if (!refs.contains(target)) throw invalid("操作对象与本次要求中的编号不一致。请核对目标题号后再执行。");
            return;
        }
    }

    private JsonNode nested(String text) {
        try {
            return store.json
                    .reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(text);
        } catch (JacksonException error) {
            throw invalid("执行参数格式无效，请重新核对。");
        }
    }

    private static void checkLanguage(List<String> targets, JsonNode id) {
        if (!id.isMissingNode() && !targets.contains(id.asString(""))) throw invalid("这门语言不在本次目标范围内。");
    }
}
