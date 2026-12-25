package com.cherryoj.problemservice.persistence;

import com.cherryoj.problemservice.persistence.PublicProblemRows.AnswerLanguage;
import com.cherryoj.problemservice.persistence.PublicProblemRows.LanguageNameRow;
import com.cherryoj.problemservice.persistence.PublicProblemRows.LanguageRow;
import com.cherryoj.problemservice.persistence.PublicProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.PublicProblemRows.SampleRow;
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
