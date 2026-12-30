package com.cherryoj.agent.persistence;

import java.util.List;
import java.util.Set;
import org.apache.ibatis.annotations.*;

@Mapper
public interface ConditionMapper {
    @Insert("INSERT INTO agent_condition_wait(step_id,language_id,job_id) VALUES(#{step},#{language},#{job})")
    void add(String step, String language, String job);

    @Delete("DELETE FROM agent_condition_wait WHERE step_id=#{step}")
    void remove(String step);

    @Select("SELECT step_id FROM agent_condition_wait WHERE job_id=#{job}")
    List<String> byJob(String job);

    @Select("""
            <script>
            SELECT step_id FROM agent_condition_wait WHERE language_id IN
            <foreach collection="languages" item="id" open="(" close=")" separator=",">#{id}</foreach>
            </script>
            """)
    List<String> byLanguages(@Param("languages") Set<String> languages);
}
