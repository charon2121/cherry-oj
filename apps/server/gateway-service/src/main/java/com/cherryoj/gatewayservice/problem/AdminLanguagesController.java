package com.cherryoj.gatewayservice.problem;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import com.cherryoj.http.ClosedRequest;
import com.cherryoj.http.Utf8Size;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/** 管理端"语言"页：读取与保存各语言的 CORE 前缀，原样转发给 problem-service。 */
@RestController
@RequestMapping("/api/admin/languages")
@Validated
public class AdminLanguagesController {

    private final AdminProblemCalls admin;
    private final ProblemServiceClient problemService;

    AdminLanguagesController(AdminGatewayAccess adminAccess, ProblemServiceClient problemService) {
        this.admin = new AdminProblemCalls(adminAccess);
        this.problemService = problemService;
    }

    @GetMapping
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminLanguageSettingListData>>> list(ServerWebExchange exchange) {
        return admin.ok(exchange, problemService::listLanguageSettings);
    }

    @PutMapping("/{languageId}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminLanguageSetting>>> update(
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @Valid @RequestBody UpdateLanguageSettingRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.updateLanguageSetting(identity, languageId, request));
    }

    record UpdateLanguageSettingRequest(
            @NotNull @Utf8Size(min = 1, max = ExecutionLimits.MAX_PREFIX_BYTES)
            String solutionPrefix,

            @NotNull @Size(min = 1, max = 64) String expectedUpdatedAt)
            implements ClosedRequest {}
}
