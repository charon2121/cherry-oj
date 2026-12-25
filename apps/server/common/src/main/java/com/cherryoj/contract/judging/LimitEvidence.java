package com.cherryoj.contract.judging;

import com.cherryoj.contract.ContractDefinition;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/** 写入冻结输入和读回执行时都要核对同一套来源规则。保留原始 JSON，拒绝缺少字段的推导依据。 */
public sealed interface LimitEvidence permits ExecutionProfile, JudgeInput {
    ContractDefinition DERIVATION =
            new ContractDefinition("/contracts/execution-profile.schema.json", "LimitDerivation");

    String limitSource();

    JsonNode limitDerivation();

    String languageId();

    String languageCalibrationId();

    default boolean validLimitSource(Pattern calibrationIds) {
        var evidence = limitDerivation();
        return switch (limitSource()) {
            case "BASE", "OVERRIDE" -> evidence == null || evidence.isNull();
            case "DERIVED" ->
                DERIVATION.matches(evidence)
                        && !evidence.get("baseLanguageId").asString().equals(languageId())
                        && evidence.get("baseCalibrationId").asString().equals(languageCalibrationId())
                        && calibrationIds.matcher(languageCalibrationId()).matches();
            case null, default -> false;
        };
    }
}
