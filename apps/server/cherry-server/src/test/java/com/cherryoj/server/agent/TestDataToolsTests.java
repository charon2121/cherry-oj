package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.problem.application.TestDataService;
import com.cherryoj.problem.application.TestDataService.DraftCases;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class TestDataToolsTests {
    private static final String ID = UUID.randomUUID().toString();
    private static final String DIGEST = "a".repeat(64);
    private final JsonMapper json = JsonMapper.builder().build();
    private final TestDataService data = mock(TestDataService.class);
    private final Tools tools = new Tools(json, List.of(new TestDataTools(data, json)));
    private final Bot bot = mock(Bot.class);
    private final Tools.Scope scope = new Tools.Scope("owner", bot, null);

    @BeforeEach
    void grantTools() {
        when(bot.autonomy()).thenReturn(AgentAutonomy.AUTONOMOUS);
        when(bot.tools()).thenReturn(List.of("testdata_list", "testdata_edit"));
    }

    private String page(Object page) {
        var entry = tools.authorize(bot, "testdata_list");
        var args = json.writeValueAsString(Map.of("problemId", ID, "page", page));
        return entry.handler().apply(tools.parse(entry, scope, args)).result();
    }

    @Test
    void pagesFitTheModelContextEvenWithTheLongestValidNames() {
        var names = IntStream.range(0, 1000).mapToObj(n -> "a".repeat(121) + n).toList();
        when(data.draftCases(ID)).thenReturn(new DraftCases(12, DIGEST, names));
        for (int number : List.of(1, 2, 50)) {
            var result = page(number);
            assertThat(result.length()).isLessThanOrEqualTo(4096);
            assertThat(json.readTree(result))
                    .isEqualTo(json.valueToTree(Map.of(
                            "page",
                            number,
                            "testcaseCount",
                            1000,
                            "testDataDigest",
                            DIGEST,
                            "names",
                            names.subList((number - 1) * 20, number * 20))));
        }
    }

    @Test
    void pageMustBeAnIntegerInRangeBeforeLookingUpAnyData() {
        for (var bad : List.of(0, 51, 1.5, "1")) {
            assertThatThrownBy(() -> page(bad)).isInstanceOf(AgentException.class);
        }
        verifyNoInteractions(data);
    }

    private record Change(String op, String name, String input, String output) {}

    private String batch(int count) {
        return batch(
                "PATCH",
                IntStream.range(0, count)
                        .mapToObj(n -> new Change("ADD", "new" + n, "", ""))
                        .toArray(Change[]::new));
    }

    private String batch(String mode, Change... changes) {
        return json.writeValueAsString(Map.of("problemId", ID, "baseDigest", DIGEST, "mode", mode, "changes", changes));
    }

    private Tools.Input parse(String args) {
        return tools.parse(tools.authorize(bot, "testdata_edit"), scope, args);
    }

    private String review(String args) {
        return tools.authorize(bot, "testdata_edit").baseline().apply(parse(args));
    }

    @Test
    void rejectsAmbiguousAndOutOfContractArgumentsBeforeReview() {
        String valid = batch(1);
        for (var bad : List.of(
                batch(0),
                batch(65),
                valid + " {}",
                valid.replace(ID, "other"),
                valid.replace(DIGEST, "NONE "),
                valid.replace("PATCH", "APPEND"),
                valid.replace("ADD", "UPSERT"),
                valid.replace("new0", "../case"),
                valid.replace("new0", "x".repeat(125)),
                valid.replace("\"name\":", "\"name\":\"old\",\"name\":"),
                valid.replace("\"name\":", "\"sourceName\":\"hidden\",\"name\":"))) {
            assertThatThrownBy(() -> parse(bad)).as(bad).isInstanceOf(AgentException.class);
        }
        verifyNoInteractions(data);
    }

    @Test
    void bothBatchSizeAndResultingCountAreBounded() {
        var names = IntStream.range(0, 937).mapToObj(Integer::toString).toList();
        when(data.draftCases(ID))
                .thenReturn(new DraftCases(5, DIGEST, names.subList(0, 936)), new DraftCases(5, DIGEST, names));
        assertThat(json.readTree(review(batch(64))).required("testcaseCount").asInt())
                .isEqualTo(1000);
        assertThatThrownBy(() -> review(batch(64))).isInstanceOf(AgentException.class);
    }

    @Test
    void invalidOperationsNeverReachApproval() {
        when(data.draftCases(ID)).thenReturn(new DraftCases(5, DIGEST, List.of("old")));
        var add = new Change("ADD", "new", "", "");
        for (var bad : List.of(
                batch("PATCH", new Change("ADD", "old", "", "")),
                batch("PATCH", new Change("ADD", "new", "", null)),
                batch("PATCH", add, add),
                batch("PATCH", new Change("UPDATE", "missing", "new", null)),
                batch("PATCH", new Change("DELETE", "missing", null, null)),
                batch("PATCH", new Change("UPDATE", "old", null, null)),
                batch("REPLACE", new Change("UPDATE", "old", "", "")),
                batch("PATCH", new Change("DELETE", "old", "", null)),
                batch("PATCH", new Change("DELETE", "old", null, null)))) {
            assertThatThrownBy(() -> review(bad)).as(bad).isInstanceOf(AgentException.class);
        }
    }

    @Test
    void changesBetweenReviewAndExecutionCannotBeRebasedSilently() {
        var entry = tools.authorize(bot, "testdata_edit");
        when(data.draftCases(ID))
                .thenReturn(
                        new DraftCases(5, DIGEST, List.of("old")),
                        new DraftCases(6, DIGEST, List.of("old")),
                        new DraftCases(5, "b".repeat(64), List.of("old")));
        var input = new Tools.Input(scope, parse(batch(1)).args(), review(batch(1)), "action");
        assertThatThrownBy(() -> entry.handler().apply(input)).isInstanceOf(AgentException.class);
        assertThatThrownBy(() -> entry.handler().apply(input)).isInstanceOf(AgentException.class);
        verify(data, never()).editDraft(any(), anyLong(), any(), any(), any());
    }
}
