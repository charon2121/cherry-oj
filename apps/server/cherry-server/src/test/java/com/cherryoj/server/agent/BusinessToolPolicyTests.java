package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.AgentStore;
import com.cherryoj.agent.EnvironmentTools;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentScope;
import com.cherryoj.problem.application.VerificationService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class BusinessToolPolicyTests {
    private static final String ID = "018fd622-3f07-7fa9-9143-8118acb5d988";
    private final JsonMapper json = JsonMapper.builder().build();

    private Bot bot(AgentAutonomy mode, AgentScope scope, String... grants) {
        return new Bot(
                "id",
                "chat",
                "bot",
                AgentAvatar.BOT,
                null,
                null,
                mode,
                scope,
                "",
                List.of(grants),
                false,
                30,
                100000,
                1,
                Instant.EPOCH,
                true);
    }

    @Test
    void resourceProbesRequireAnAddressableTargetAndLiveDomainPermission() {
        var verification = mock(VerificationService.class);
        var domain = new BusinessResources(null, null, null, null, verification, null, null, null, json);
        var store = new AgentStore(null, null, null, json, null, null);
        var tools = new Tools(
                json,
                List.of(
                        new DataVerificationTools(verification, json),
                        new ProblemTools(json, null, null, null, null, null),
                        new EnvironmentTools(store, domain)));
        var bot = bot(
                AgentAutonomy.AUTONOMOUS,
                AgentScope.PRIVATE,
                "problem_read",
                "testdata_verify",
                "resource_list",
                "resource_inspect",
                "environment_changes",
                "resource_compare");
        assertThat(canProbe(tools, bot, "resource_inspect")).isTrue();
        assertThat(canProbe(tools, bot, "resource_compare")).isFalse();
        assertThat(canProbe(tools, bot, "resource_list")).isFalse();
        assertThat(canProbe(tools, bot, "environment_changes")).isFalse();
        when(verification.enabled()).thenReturn(true);
        assertThat(canProbe(tools, bot, "resource_list")).isTrue();
        assertThat(canProbe(tools, bot, "environment_changes")).isTrue();
        var advisor = bot(AgentAutonomy.ADVISOR, AgentScope.ALL, "testdata_verify", "environment_changes");
        assertThat(canProbe(tools, advisor, "environment_changes")).isFalse();
    }

    private boolean canProbe(Tools tools, Bot bot, String name) {
        var probe = tools.authorize(bot, name).policy().probe();
        return probe.usable(permission -> tools.allowed(bot, permission), ID, false);
    }

    @Test
    void publicEditsNeedExplicitScopeAndOnlyIndependentOverridesAdvanceBaselines() {
        var tools = new Tools(
                json,
                List.of(
                        new ProblemTools(json, null, null, null, null, null),
                        new ProblemDeliveryTools(json, null, null, null, null, null)));
        var privateBot = bot(AgentAutonomy.AUTONOMOUS, AgentScope.PRIVATE, "problem_update_public", "problem_revert");
        assertThat(tools.functions(privateBot)).isEmpty();
        var partial = bot(AgentAutonomy.AUTONOMOUS, AgentScope.ALL, "problem_revert");
        assertThat(tools.functions(partial)).isEmpty();
        var full = bot(
                AgentAutonomy.AUTONOMOUS,
                AgentScope.ALL,
                "problem_update_public",
                "problem_revert",
                "problem_set_limits",
                "problem_publish");
        assertThat(tools.functions(full)).hasSize(4);
        var publish = tools.authorize(full, "problem_publish").policy();
        var limits = tools.authorize(full, "problem_set_limits").policy();
        assertThat(publish.releaseAllowed()).isTrue();
        assertThat(limits.releaseAllowed()).isFalse();
        var args = json.createObjectNode().put("kind", "OVERRIDE").put("languageId", "cpp");
        assertThat(limits.batchKey(args)).isEqualTo("cpp");
        assertThat(publish.batchKey(args)).isNull();
        assertThat(limits.batchKey(json.createObjectNode().put("kind", "OVERRIDE")))
                .isNull();
        assertThat(limits.batchKey(args.put("kind", "BASE"))).isNull();
    }
}
