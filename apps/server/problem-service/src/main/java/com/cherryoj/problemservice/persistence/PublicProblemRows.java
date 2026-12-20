package com.cherryoj.problemservice.persistence;

import java.time.LocalDateTime;

public final class PublicProblemRows {

    private PublicProblemRows() {}

    public record ProblemRow(
            String problemId,
            String slug,
            String codeMode,
            String title,
            String statementMarkdown,
            String inputDescriptionMarkdown,
            String outputDescriptionMarkdown,
            String constraintsMarkdown,
            String hintMarkdown,
            String difficulty,
            String tagsJson,
            LocalDateTime updatedAt) {}

    public record SampleRow(
            String problemId, int ordinal, String inputText, String expectedOutputText, String explanationMarkdown) {}

    public record LanguageRow(
            String problemId, String languageId, String displayName, int displayOrder, String starterCode) {}

    public record AnswerLanguage(
            String problemId,
            String testDataLocation,
            String limitSetId,
            boolean core,
            String languageId,
            String displayName,
            String starterCode,
            String judgeTemplate) {}

    public record LanguageNameRow(String languageId, String displayName) {}
}
