package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckCode.*;
import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckItem;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishLanguageCheck;
import java.util.List;
import org.junit.jupiter.api.Test;

class ProblemPublicationServiceTests {
    private static final PublishCheckItem CONTENT_OK = new PublishCheckItem(CONTENT, true, "题面完整");
    private static final PublishCheckItem SAMPLES_OK = new PublishCheckItem(SAMPLES, true, "样例完整");
    private static final PublishCheckItem DATA_OK = new PublishCheckItem(TEST_DATA, true, "数据有效");
    private static final List<PublishCheckItem> LOCAL =
            List.of(DATA_OK, new PublishCheckItem(LANGUAGE, true, "已配置语言"), SAMPLES_OK, CONTENT_OK);

    private static PublishLanguageCheck language(String id, boolean online, boolean calibrated) {
        return new PublishLanguageCheck(
                id,
                online && calibrated,
                List.of(
                        new PublishCheckItem(CALIBRATION, calibrated, id),
                        new PublishCheckItem(LANGUAGE, true, id),
                        new PublishCheckItem(ONLINE_JUDGE_NODE, online, id)));
    }

    @Test
    void reorderedLocalAndLanguageChecksKeepTheirMeaningAndDisplayOrder() {
        var report = ProblemPublicationService.summarize(
                LOCAL, List.of(language("cpp", true, false), language("c", true, true)));
        assertThat(report.ready()).isTrue();
        assertThat(report.checks())
                .containsExactly(
                        CONTENT_OK,
                        SAMPLES_OK,
                        new PublishCheckItem(LANGUAGE, true, "c"),
                        DATA_OK,
                        new PublishCheckItem(ONLINE_JUDGE_NODE, true, "c"),
                        new PublishCheckItem(CALIBRATION, true, "c"));
    }

    @Test
    void complementaryFailuresCannotBeCombinedIntoAReadyLanguage() {
        var report = ProblemPublicationService.summarize(
                LOCAL, List.of(language("cpp", true, false), language("c", false, true)));
        assertThat(report.ready()).isFalse();
        assertThat(report.checks())
                .filteredOn(check -> !check.passed())
                .containsExactly(new PublishCheckItem(CALIBRATION, false, "cpp"));
    }

    @Test
    void noLanguageKeepsLocalReasonAndBlocksRemoteChecks() {
        var missing = new PublishCheckItem(LANGUAGE, false, "尚未选择语言");
        var report = ProblemPublicationService.summarize(List.of(DATA_OK, missing, CONTENT_OK, SAMPLES_OK), List.of());
        assertThat(report.ready()).isFalse();
        assertThat(report.checks())
                .containsExactly(
                        CONTENT_OK,
                        SAMPLES_OK,
                        missing,
                        DATA_OK,
                        new PublishCheckItem(ONLINE_JUDGE_NODE, false, "请先配置语言。"),
                        new PublishCheckItem(CALIBRATION, false, "请先配置语言。"));
    }
}
