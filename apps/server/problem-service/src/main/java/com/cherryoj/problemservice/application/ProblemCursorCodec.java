package com.cherryoj.problemservice.application;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States.Sort;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.domain.Sha256;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
final class ProblemCursorCodec {

    static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss.SSSSSS", Locale.ROOT)
            .withResolverStyle(ResolverStyle.STRICT);

    private final ObjectMapper objectMapper;

    ProblemCursorCodec(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    String encode(Sort sort, String key, String id, String filterFingerprint) {
        try {
            byte[] json = objectMapper.writeValueAsBytes(new CursorPayload(sort.name(), key, id, filterFingerprint));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(json);
        } catch (Exception error) {
            throw new IllegalStateException("Could not encode problem cursor", error);
        }
    }

    CursorPosition decode(String cursor, Sort expectedSort, String expectedFilterFingerprint) {
        try {
            if (cursor == null) {
                return null;
            }
            if (cursor.isBlank() || cursor.length() > ProblemTextLimits.MAX_CURSOR_LENGTH) {
                throw invalid();
            }
            byte[] json = Base64.getUrlDecoder().decode(cursor);
            CursorPayload payload = objectMapper.readValue(json, CursorPayload.class);
            if (!expectedSort.name().equals(payload.sort())
                    || !expectedFilterFingerprint.equals(payload.filterFingerprint())
                    || !UUID.fromString(payload.id()).toString().equals(payload.id())
                    || !cursor.equals(encode(expectedSort, payload.key(), payload.id(), expectedFilterFingerprint))) {
                throw invalid();
            }
            if (expectedSort == Sort.TITLE_ASC) {
                if (!payload.key().matches("[0-9a-f]{64}")) throw invalid();
            } else {
                LocalDateTime.parse(payload.key(), DATE_TIME);
            }
            return new CursorPosition(payload.key(), payload.id());
        } catch (ProblemApiException error) {
            throw error;
        } catch (Exception error) {
            throw invalid();
        }
    }

    private static ProblemApiException invalid() {
        return new ProblemApiException(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "题库游标无效或已与筛选条件失配。");
    }

    record CursorPosition(String key, String id) {
        String verifiedTitle(String title) {
            // 同一只读事务内取回原排序键，改名或不再公开时不能从新的排序位置续页。
            if (title == null || !Sha256.hex(title).equals(key)) throw invalid();
            return title;
        }
    }

    private record CursorPayload(String sort, String key, String id, String filterFingerprint) {}
}
