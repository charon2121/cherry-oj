package com.cherryoj.problemservice.persistence;

import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface ProblemPackageMapper {
    record Material(String authoringJson, String limitHintsJson) {}

    record Language(
            String languageId,
            int packageOrder,
            String referenceSource,
            String inactiveStarter,
            String inactiveTemplate) {}

    record Receipt(String digest, String id, String slug) {}

    @Select("SELECT EXISTS(SELECT 1 FROM problem WHERE slug=#{slug})")
    boolean slugExists(String slug);

    @Select("SELECT @@session.max_allowed_packet")
    long maxAllowedPacket();

    @Select("SELECT authoring_json,limit_hints_json FROM problem_package_material WHERE problem_id=UUID_TO_BIN(#{id})")
    Material material(String id);

    @Select("""
            SELECT language_id,package_order,reference_source,inactive_starter,inactive_template FROM problem_package_language
            WHERE problem_id=UUID_TO_BIN(#{id}) ORDER BY package_order,language_id
            """)
    List<Language> languages(String id);

    @Insert("""
            INSERT INTO problem_package_material (problem_id, authoring_json, limit_hints_json)
            VALUES (UUID_TO_BIN(#{id}), #{authoring}, #{hints}) AS incoming
            ON DUPLICATE KEY UPDATE authoring_json=incoming.authoring_json, limit_hints_json=incoming.limit_hints_json
            """)
    void saveMaterial(@Param("id") String id, @Param("authoring") String authoring, @Param("hints") String hints);

    @Insert("""
            INSERT INTO problem_package_language (problem_id,language_id,package_order,reference_source,inactive_starter,inactive_template)
            VALUES (UUID_TO_BIN(#{id}),#{lang.languageId},#{lang.packageOrder},#{lang.referenceSource},#{lang.inactiveStarter},#{lang.inactiveTemplate}) AS incoming
            ON DUPLICATE KEY UPDATE package_order=incoming.package_order,reference_source=incoming.reference_source,
                inactive_starter=incoming.inactive_starter,inactive_template=incoming.inactive_template
            """)
    void saveLanguage(@Param("id") String id, @Param("lang") Language language);

    @Insert("""
            INSERT INTO problem_package_import (actor_id,idempotency_key,request_digest,problem_id,result_slug)
            VALUES (UUID_TO_BIN(#{actor}),UUID_TO_BIN(#{key}),UNHEX(#{digest}),UUID_TO_BIN(#{id}),#{slug})
            ON DUPLICATE KEY UPDATE request_digest=problem_package_import.request_digest
            """)
    void claim(
            @Param("actor") String actor,
            @Param("key") String key,
            @Param("digest") String digest,
            @Param("id") String id,
            @Param("slug") String slug);

    @Select("""
            SELECT LOWER(HEX(request_digest)) AS digest, BIN_TO_UUID(problem_id) AS id,result_slug AS slug
            FROM problem_package_import WHERE actor_id=UUID_TO_BIN(#{actor}) AND idempotency_key=UUID_TO_BIN(#{key}) FOR UPDATE
            """)
    Receipt receipt(@Param("actor") String actor, @Param("key") String key);
}
