package com.cherryoj.problem.persistence;

import com.cherryoj.problem.persistence.PublicProblemRows.AnswerLanguage;
import com.cherryoj.problem.persistence.PublicProblemRows.LanguageNameRow;
import com.cherryoj.problem.persistence.PublicProblemRows.LanguageRow;
import com.cherryoj.problem.persistence.PublicProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.PublicProblemRows.SampleRow;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface PublicProblemMapper {

    List<ProblemRow> findPublicProblems(PublicProblemSearch search);

    String findPublicTitle(@Param("problemId") String problemId);

    ProblemRow findPublicProblemBySlug(@Param("slug") String slug);

    List<AnswerLanguage> findAnswerLanguages(@Param("slug") String slug);

    List<SampleRow> findSamples(@Param("problemId") String problemId);

    List<LanguageRow> findLanguages(@Param("problemIds") List<String> problemIds);

    List<LanguageNameRow> findLanguageNames();
}
