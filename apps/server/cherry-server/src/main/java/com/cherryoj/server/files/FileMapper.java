package com.cherryoj.server.files;

import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface FileMapper {
    record Metadata(String contentType, int sizeBytes, byte[] sha256) {}

    record Expiry(String id, Instant expiresAt) {}

    @Insert("""
        INSERT INTO stored_file(id,owner_id,purpose,content_type,size_bytes,sha256,created_at,expires_at)
        VALUES(#{id},#{owner},#{purpose},#{file.contentType},#{file.sizeBytes},#{file.sha256},#{now},#{expiresAt})
        """)
    void reserve(String id, String owner, String purpose, Metadata file, Instant now, Instant expiresAt);

    @Update("UPDATE stored_file SET available=TRUE WHERE id=#{id} AND expires_at>#{now}")
    int publish(String id, Instant now);

    @Select("""
        SELECT content_type,size_bytes,sha256 FROM stored_file
        WHERE id=#{id} AND owner_id=#{owner} AND purpose=#{purpose}
          AND (#{reference} IS NULL OR reference_id=#{reference})
          AND available AND (expires_at IS NULL OR expires_at>#{now})
        """)
    Metadata find(String id, String owner, String purpose, Instant now, String reference);

    @Update("""
        UPDATE stored_file SET reference_id=#{reference},expires_at=NULL
        WHERE id=#{id} AND owner_id=#{owner} AND purpose=#{purpose}
          AND available AND expires_at>#{now} AND reference_id IS NULL
        """)
    int attach(String id, String owner, String purpose, String reference, Instant now);

    @Update("""
        UPDATE stored_file SET reference_id=NULL,expires_at=#{expiresAt}
        WHERE id=#{id} AND owner_id=#{owner} AND purpose=#{purpose} AND reference_id=#{reference}
        """)
    int detach(String id, String owner, String purpose, String reference, Instant expiresAt);

    @Select("SELECT id,expires_at FROM stored_file WHERE expires_at IS NOT NULL ORDER BY expires_at,id")
    List<Expiry> expiring();

    @Select("SELECT expires_at FROM stored_file WHERE id=#{id} FOR UPDATE")
    Instant lockExpiry(String id);

    @Delete("DELETE FROM stored_file WHERE id=#{id} AND expires_at<=#{now}")
    void forget(String id, Instant now);
}
