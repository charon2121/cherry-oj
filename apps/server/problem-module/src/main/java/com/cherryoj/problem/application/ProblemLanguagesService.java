package com.cherryoj.problem.application;

import com.cherryoj.contract.judging.JudgingDtos;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.PublicProblemDtos;
import com.cherryoj.problem.integration.judging.JudgingClient;
import com.cherryoj.problem.persistence.PublicProblemMapper;
import com.cherryoj.problem.persistence.PublicProblemRows.AnswerLanguage;
import com.cherryoj.problem.storage.TestDataStore;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class ProblemLanguagesService {
    private final PublicProblemMapper problems;
    private final TestDataStore data;
    private final JudgingClient judging;

    public ProblemLanguagesService(PublicProblemMapper problems, TestDataStore data, JudgingClient judging) {
        this.problems = problems;
        this.data = data;
        this.judging = judging;
    }

    public PublicProblemDtos.ProblemLanguages ready(String slug, String traceparent) {
        var languages = problems.findAnswerLanguages(slug);
        if (languages.isEmpty()) {
            throw new ProblemApiException(FailureKind.NOT_FOUND, "PROBLEM_NOT_FOUND", "公开题目不存在。");
        }
        var problem = languages.getFirst();
        if (problem.testDataLocation() == null || problem.languageId() == null)
            return new PublicProblemDtos.ProblemLanguages(List.of());
        TestDataStore.Info info;
        try {
            info = data.describe(problem.problemId(), problem.testDataLocation());
        } catch (TestDataStore.AssetException error) {
            return new PublicProblemDtos.ProblemLanguages(List.of());
        }
        var ids = languages.stream().map(AnswerLanguage::languageId).toList();
        var response = judging.problemReadiness(
                ProblemReadinessChecks.readinessRequest(problem.problemId(), info, ids),
                problem.limitSetId(),
                traceparent);
        var rows = ProblemReadinessChecks.orderedLanguageRows(
                ids, response == null ? null : response.languages(), JudgingDtos.ProblemLanguageReadiness::languageId);
        var ready = new ArrayList<PublicProblemDtos.ProblemLanguage>();
        for (int i = 0; i < languages.size(); i++) {
            var row = rows.get(i);
            if (!row.consistent()) throw ProblemReadinessChecks.invalidResponse();
            if (!row.ready()) continue;
            var language = languages.get(i);
            if (problem.core()
                    && (language.judgeTemplate() == null
                            || language.judgeTemplate().isBlank())) continue;
            ready.add(new PublicProblemDtos.ProblemLanguage(
                    language.languageId(), language.displayName(), language.starterCode()));
        }
        return new PublicProblemDtos.ProblemLanguages(List.copyOf(ready));
    }
}
