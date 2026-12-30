package com.cherryoj.agent;

import static com.cherryoj.agent.Tools.Trait.*;
import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.Tools.Execution;
import com.cherryoj.agent.Tools.Policy;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentScope;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ToolPolicyTests {
    private final JsonMapper json = JsonMapper.builder().build();
    private final AgentStore store = new AgentStore(null, null, null, json, null, null);

    private Bot bot(AgentAutonomy mode, String... grants) {
        return new Bot(
                "id",
                "chat",
                "bot",
                AgentAvatar.BOT,
                null,
                null,
                mode,
                AgentScope.PRIVATE,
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
    void registrationControlsWorkAndApprovalEvenForANewTool() {
        var enabled = new AtomicBoolean();
        var tools = new Tools(
                json,
                List.of(registry -> registry.addWhen(
                        enabled::get,
                        "custom_action",
                        "label",
                        "group",
                        "",
                        true,
                        Policy.of(WORK, MUTATION, DELEGATE),
                        Execution.ATOMIC,
                        i -> null,
                        i -> null)));
        var automatic = bot(AgentAutonomy.AUTONOMOUS, "custom_action");
        assertFalse(tools.needsWork(automatic));
        assertFalse(tools.allowed(automatic, "custom_action"));
        assertTrue(tools.functions(automatic).isEmpty());
        assertTrue(tools.capabilityGroups(automatic, Set.of(), true).containsKey("environmentUnavailable"));
        enabled.set(true);
        assertTrue(tools.needsWork(automatic));
        assertFalse(tools.requiresApproval(automatic, tools.authorize(automatic, "custom_action")));
        var assisted = bot(AgentAutonomy.COPILOT, "custom_action");
        assertTrue(tools.requiresApproval(assisted, tools.authorize(assisted, "custom_action")));
        var advisor = bot(AgentAutonomy.ADVISOR, "custom_action");
        assertFalse(tools.needsWork(advisor));
        assertThrows(AgentException.class, () -> tools.authorize(advisor, "custom_action"));
        assertTrue(tools.capabilityGroups(advisor, Set.of(), true).containsKey("policyBlocked"));
        assertFalse(tools.needsWork(bot(AgentAutonomy.AUTONOMOUS)));
        assertFalse(tools.policy("removed").readOnly());
        assertFalse(tools.policy("removed").releaseAllowed());
        assertThrows(IllegalArgumentException.class, () -> Policy.of(READ, MUTATION));
    }

    @Test
    void onlyARelevantAndReadableResourceCanRequireInvestigation() {
        var tools =
                new Tools(json, List.of(new ConversationTools(store), new EnvironmentTools(store, (scope, query) -> {
                    throw new AssertionError("No speculative reads");
                })));
        var bot = bot(
                AgentAutonomy.AUTONOMOUS,
                "resource_inspect",
                "resource_list",
                "task_list",
                "task_inspect",
                "task_cancel",
                "memory_search",
                "memory_save",
                "environment_describe",
                "evidence_read");
        assertTrue(tools.canInvestigate(bot, "resource_inspect", null, false));
        assertFalse(tools.canInvestigate(bot, "resource_list", null, false));
        assertFalse(tools.canInvestigate(bot, "resource_inspect", "problem", false));
        assertFalse(tools.canInvestigate(bot, "resource_relations", null, true));
        assertFalse(tools.canInvestigate(bot, "environment_describe", null, true));
        assertFalse(tools.canInvestigate(bot, "evidence_read", null, false));
        assertTrue(tools.canInvestigate(bot, "evidence_read", null, true));
        assertTrue(tools.policy("task_inspect").readOnly());
        assertFalse(tools.allowed(bot, "memory_save"));
        assertFalse(tools.allowed(bot, "memory_search"));
        assertTrue(tools.requiresApproval(bot, tools.authorize(bot, "task_cancel")));
    }
}
