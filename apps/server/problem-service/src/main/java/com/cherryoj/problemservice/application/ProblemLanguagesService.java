package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.PublicProblemDtos;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.persistence.PublicProblemMapper;
import com.cherryoj.problemservice.persistence.PublicProblemRows.AnswerLanguage;
import com.cherryoj.problemservice.storage.TestDataStore;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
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
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "公开题目不存在。");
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
                new JudgingDtos.ProblemReadinessRequest(
                        problem.problemId(), info.digest(), info.testcaseCount(), info.maxTestcaseIoBytes(), ids),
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
