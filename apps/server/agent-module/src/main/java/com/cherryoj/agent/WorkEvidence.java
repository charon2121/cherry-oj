package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.persistence.WorkHistory;
import com.cherryoj.agent.persistence.WorkHistory.Entry;
import com.cherryoj.contract.States.AgentActionStatus;
import java.util.*;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import tools.jackson.databind.ObjectMapper;

/** 同一修订内的历史事实。最佳操作仅供定位，不能替代交付前按当前业务状态重新核验。 */
record WorkEvidence(
        String summary,
        String latestTool,
        int stagnant,
        boolean investigated,
        boolean regressed,
        String bestActionId,
        String problemId,
        boolean readableReceipt) {
    static WorkEvidence empty() {
        return new WorkEvidence("", null, 0, false, false, null, null, false);
    }

    static WorkEvidence load(AgentStore store, Tools tools, Work run, Predicate<String> allowed, Workspace current) {
        return batch(
                        store.db,
                        store.json,
                        List.of(run),
                        allowed,
                        name -> tools.policy(name).readOnly(),
                        ignored -> current)
                .get(run.id());
    }

    static Map<String, WorkEvidence> loadAll(
            AgentStore store, Tools tools, Collection<Work> runs, Predicate<String> allowed) {
        return batch(
                store.db,
                store.json,
                runs,
                allowed,
                name -> tools.policy(name).readOnly(),
                run -> run.workspace(store.json));
    }

    static Map<String, WorkEvidence> batch(
            WorkHistory db,
            ObjectMapper json,
            Collection<Work> runs,
            Predicate<String> allowed,
            Predicate<String> readOnly,
            Function<Work, Workspace> snapshot) {
        if (runs.isEmpty()) return Map.of();
        String chat = runs.iterator().next().conversationId();
        if (runs.stream().anyMatch(r -> !r.conversationId().equals(chat)))
            throw new IllegalArgumentException("Mixed conversations");
        var ids = runs.stream().map(Work::id).distinct().toList();
        var rows = db.workHistory(chat, ids).stream()
                .filter(e -> allowed.test(e.tool()))
                .collect(Collectors.groupingBy(Entry::runId));
        var result = new HashMap<String, WorkEvidence>();
        for (var run : runs) {
            result.put(
                    run.id(),
                    project(json, run, rows.getOrDefault(run.id(), List.of()), snapshot.apply(run), readOnly));
        }
        return Map.copyOf(result);
    }

    private record Range(
            String tool,
            String problem,
            String language,
            String reference,
            String selection,
            String basis,
            int total) {}

    private record Read(String tool, String selection, String version) {}

    static WorkEvidence project(
            ObjectMapper json, Work run, List<Entry> rows, Workspace ws, Predicate<String> readOnly) {
        var groups = new LinkedHashMap<Range, Series>();
        var diagnostics = new HashSet<Read>();
        Series latest = null;
        boolean investigated = false;
        for (var row : rows) {
            // 查询与上下文快照之间可能已收到修订。不同修订即使属于同一个工作也不合并。
            if (!row.runId().equals(run.id()) || !Objects.equals(run.revisedAt(), row.revisedAt())) continue;
            if (EnvironmentTools.exploration(row.tool()) || readOnly.test(row.tool())) {
                if (diagnostic(row)
                        && diagnostics.add(new Read(row.tool(), row.selection(), row.receipt()))
                        && latest != null
                        && latest.related(row)) investigated = true;
                continue;
            }
            var score = ActionScore.from(json, row, ws);
            var key = new Range(
                    row.tool(),
                    row.problemId(),
                    row.languageId(),
                    row.reference(),
                    row.selection(),
                    score.basis(),
                    score.total());
            latest = groups.computeIfAbsent(key, ignored -> new Series());
            latest.add(row, score);
            groups.putLast(key, latest);
            investigated = false;
        }
        if (latest == null) return empty();
        var lines = groups.reversed().values().stream()
                .map(Series::summary)
                .filter(s -> !s.isEmpty())
                .toList();
        String summary = lines.stream().limit(4).collect(Collectors.joining(" "));
        if (lines.size() > 4) summary += "另有 " + (lines.size() - 4) + " 项不同范围的记录。";
        return new WorkEvidence(
                summary,
                latest.last.tool(),
                latest.stagnant,
                investigated,
                latest.regressed(),
                latest.best == null ? null : latest.best.id(),
                latest.last.problemId(),
                !latest.actions.isEmpty());
    }

    private static boolean diagnostic(Entry row) {
        // 没有可比较的页版本时，同一查询最多计一次。仅刷新环境说明或等待不视为诊断。
        return row.status() == AgentActionStatus.SUCCEEDED
                && row.selection() != null
                && EnvironmentTools.exploration(row.tool())
                && !row.tool().equals(EnvironmentTools.DESCRIBE)
                && !row.tool().equals(EnvironmentTools.WAIT);
    }

    private static final class Series {
        private final List<ActionScore> rounds = new ArrayList<>();
        private final Set<String> actions = new HashSet<>();
        private Entry last;
        private Entry best;
        private int bestRound;
        private int stagnant;

        void add(Entry row, ActionScore score) {
            if (score.stale()) {
                best = null;
                stagnant = 0;
            } else if (score.comparable()) {
                var previous = rounds.isEmpty() ? null : rounds.getLast();
                int passed = score.counts().passed();
                stagnant = score.stagnantAfter(previous, stagnant);
                if (best == null || passed > bestScore().counts().passed()) {
                    best = row;
                    bestRound = rounds.size() + 1;
                }
            } else {
                stagnant = row.status() == AgentActionStatus.FAILED
                                && last != null
                                && last.status() == AgentActionStatus.FAILED
                                && score.counts() == null
                        ? stagnant + 1
                        : 0;
                // 只比较同一目标、参数及基线下的操作状态。缺少业务回执的验证不能降格为成功。
                if (row.status() == AgentActionStatus.SUCCEEDED
                        && row.selection() != null
                        && !ActionScore.required(row.tool())) {
                    best = row;
                    bestRound = rounds.size() + 1;
                }
            }
            rounds.add(score);
            if (row.receipt() != null) actions.add(row.id());
            last = row;
        }

        boolean related(Entry read) {
            if (read.tool().equals(EnvironmentTools.EVIDENCE)) return actions.contains(read.reference());
            if (last.problemId() != null) {
                return last.problemId().equals(read.problemId())
                        || "PROBLEM".equals(read.resource()) && last.problemId().equals(read.reference());
            }
            return last.reference() != null && last.reference().equals(read.reference())
                    || "TASK".equals(read.resource()) && last.runId().equals(read.reference());
        }

        private ActionScore bestScore() {
            return rounds.get(bestRound - 1);
        }

        boolean regressed() {
            if (best == null) return false;
            var latest = rounds.getLast();
            if (latest.label().isEmpty()) return last.status() == AgentActionStatus.FAILED;
            return latest.comparable()
                    && latest.counts().passed() < bestScore().counts().passed();
        }

        String summary() {
            var latest = rounds.getLast();
            if (latest.label().isEmpty()) {
                if (stagnant == 0 && !regressed()) return "";
                String history = regressed() ? "第 " + bestRound + " 次曾成功，" : "";
                return "同一操作" + history + (stagnant == 0 ? "本次失败。" : "已连续失败 " + (stagnant + 1) + " 次。");
            }
            // 轮次和最佳只标注在对应的那一项上。最新值已在本次回执中出现时，只补充变化。
            if (rounds.size() == 1) return latest.reported() ? "" : latest.label() + "第 1 轮 " + latest.display() + "。";
            var text = new StringBuilder(latest.label());
            int first = Math.max(0, rounds.size() - 8);
            var entries = new StringJoiner("，");
            for (int i = 0; i < rounds.size(); i++) {
                boolean peak = best != null && bestRound == i + 1;
                if (i < first && !peak) continue;
                boolean current = i + 1 == rounds.size();
                String label = "第 " + (i + 1) + " 轮";
                if (current && latest.reported()) {
                    label += peak ? "达到历史最佳" : "为本轮";
                } else {
                    label += " " + rounds.get(i).display();
                    if (peak || current) label += "（" + (peak && current ? "最新、历史最佳" : peak ? "历史最佳" : "最新") + "）";
                }
                entries.add(label);
            }
            text.append(entries);
            if (regressed()) text.append("，较最佳退步");
            if (stagnant > 0 && !latest.reported())
                text.append("，连续 ").append(stagnant).append(" 轮无改善");
            return text.append("。").toString();
        }
    }
}
