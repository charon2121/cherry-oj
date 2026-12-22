package com.cherryoj.problemservice.api;

import com.cherryoj.contract.States;
import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.api.LanguageSettingDtos.LanguageSetting;
import com.cherryoj.problemservice.api.LanguageSettingDtos.LanguageSettingList;
import com.cherryoj.problemservice.api.LanguageSettingDtos.UpdateLanguageSettingRequest;
import com.cherryoj.problemservice.application.LanguageSettingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/internal/admin/languages")
public class LanguageSettingController {

    private final LanguageSettingService languages;

    public LanguageSettingController(LanguageSettingService languages) {
        this.languages = languages;
    }

    @GetMapping
    ResponseEntity<LanguageSettingList> list() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(languages.list());
    }

    @PutMapping("/{languageId}")
    ResponseEntity<LanguageSetting> update(
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @Valid @RequestBody UpdateLanguageSettingRequest request) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(languages.update(
                        languageId, request, CurrentCall.requireUser().id()));
    }
}
