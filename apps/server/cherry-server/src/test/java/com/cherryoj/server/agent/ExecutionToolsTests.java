package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentAvatar;
import com.cherryoj.contract.States.AgentScope;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ExecutionToolsTests {
    @Test
    void disablingTrialsOnlyRemovesSelfTestFromSandboxTools() {
        var events = mock(AgentEvents.class);
        when(events.sandboxEnabled()).thenReturn(true);
        var json = JsonMapper.builder().build();
        var provider = new ExecutionTools(events, json, null, null, null, null, null, null, false);
        var tools = new Tools(json, List.of(provider));
        var bot = new Bot(
                "id",
                "chat",
                "test",
                AgentAvatar.BOT,
                null,
                null,
                AgentAutonomy.COPILOT,
                AgentScope.PRIVATE,
                "",
                List.of("code_run", "calibration_run"),
                false,
                10,
                100000,
                1,
                Instant.EPOCH,
                true);

        assertThat(tools.catalog())
                .filteredOn(t -> t.name().equals("code_run"))
                .singleElement()
                .satisfies(t -> assertThat(t.description()).contains("不可用"));
        assertThat(tools.functions(bot)).extracting(f -> f.name()).containsExactly("calibration_run");
        assertThatThrownBy(() -> tools.authorize(bot, "code_run")).isInstanceOf(AgentException.class);
    }
}
