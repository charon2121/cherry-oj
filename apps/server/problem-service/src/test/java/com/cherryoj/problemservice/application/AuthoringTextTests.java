package com.cherryoj.problemservice.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemLanguageInput;
import com.cherryoj.problemservice.api.LanguageSettingDtos.UpdateLanguageSettingRequest;
import com.cherryoj.problemservice.api.ProblemApiException;
import jakarta.validation.Validation;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AuthoringTextTests {
    @Test
    void proposalCountsCodePointsAndRejectsLoneSurrogates() {
        var node = JsonMapper.shared().createObjectNode();
        for (var text : List.of("a".repeat(160), "图".repeat(160), "🍒".repeat(160))) {
            node.put("knowledgePoint", text);
            assertThat(AuthoringInput.requiredCharacters(node, "knowledgePoint", 160))
                    .isEqualTo(text);
            node.put("knowledgePoint", text + "a");
            assertThatThrownBy(() -> AuthoringInput.requiredCharacters(node, "knowledgePoint", 160))
                    .isInstanceOf(ProblemApiException.class);
        }
        node.put("knowledgePoint", String.valueOf(Character.MIN_HIGH_SURROGATE));
        assertThatThrownBy(() -> AuthoringInput.requiredCharacters(node, "knowledgePoint", 160))
                .isInstanceOf(ProblemApiException.class);
    }

    @Test
    void driverAndPrefixUseEncodedBytes() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            String driver = "🍒".repeat(1 << 18);
            String prefix = "图".repeat(21845) + "\n";
            assertThat(validator.validate(new ProblemLanguageInput("cpp", "", driver)))
                    .isEmpty();
            assertThat(validator.validate(new ProblemLanguageInput("cpp", "", driver + "a")))
                    .hasSize(1);
            assertThat(validator.validate(new UpdateLanguageSettingRequest(prefix, LocalDateTime.now())))
                    .isEmpty();
            assertThat(validator.validate(new UpdateLanguageSettingRequest("a" + prefix, LocalDateTime.now())))
                    .hasSize(1);
        }
    }
}
