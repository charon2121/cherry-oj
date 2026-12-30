package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.*;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.problem.application.ProblemAgentEdits;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ProblemToolsTests {
    private final JsonMapper json = JsonMapper.builder().build();
    private final AdminProblemService admin = mock(AdminProblemService.class);
    private final ProblemAgentEdits edits = mock(ProblemAgentEdits.class);
    private final Tools tools = new Tools(json, List.of(new ProblemTools(json, null, admin, edits, null, null)));

    private Bot bot(AgentScope scope, String... tools) {
        return new Bot(
                "bot",
                "chat",
                "题库助手",
                AgentAvatar.BOOK,
                null,
                null,
                AgentAutonomy.AUTONOMOUS,
                scope,
                "",
                List.of(tools),
                false,
                10,
                100000,
                1,
                Instant.EPOCH,
                true);
    }

    @Test
    void modelUndoNeedsBothToolsAndPublicScope() {
        for (var bot : List.of(
                bot(AgentScope.ALL, "problem_revert"),
                bot(AgentScope.ALL, "problem_update_public"),
                bot(AgentScope.PRIVATE, "problem_revert", "problem_update_public"))) {
            assertThat(tools.functions(bot)).extracting(f -> f.name()).doesNotContain("problem_revert");
            assertThatThrownBy(() -> tools.authorize(bot, "problem_revert")).isInstanceOf(AgentException.class);
        }
    }

    @Test
    void modelUndoBindsOriginalActionToTheSpecifiedProblemAndRejectsLaterEdits() {
        var bot = bot(AgentScope.ALL, "problem_update_public", "problem_revert");
        var entry = tools.authorize(bot, "problem_revert");
        String action = UUID.randomUUID().toString();
        String problem = UUID.randomUUID().toString();
        String other = UUID.randomUUID().toString();
        when(edits.describe("owner", bot.id(), action))
                .thenReturn(new ProblemAgentEdits.Edit(problem, List.of("title"), 5, false));
        var scope = new Tools.Scope("owner", bot, null);
        var wrong = tools.parse(entry, scope, json.writeValueAsString(Map.of("problemId", other, "actionId", action)));
        assertThatThrownBy(() -> entry.baseline().apply(wrong)).isInstanceOf(AgentException.class);
        verifyNoInteractions(admin);

        var current = mock(Problem.class);
        when(current.id()).thenReturn(problem);
        when(current.status()).thenReturn(ProblemStatus.ACTIVE);
        when(current.visibility()).thenReturn(Visibility.PUBLIC);
        when(current.rowVersion()).thenReturn(5L);
        when(admin.getProblem(problem)).thenReturn(current);
        var input =
                tools.parse(entry, scope, json.writeValueAsString(Map.of("problemId", problem, "actionId", action)));
        var baseline = json.readTree(entry.baseline().apply(input));
        assertThat(baseline.required("rowVersion").asLong()).isEqualTo(5);
        assertThat(baseline.at("/fields/0").asString()).isEqualTo("title");
        when(current.rowVersion()).thenReturn(6L);
        assertThatThrownBy(() -> entry.baseline().apply(input)).isInstanceOf(AgentException.class);
        verify(edits, never()).revert(any(), any(), any(), anyLong());
    }
}
