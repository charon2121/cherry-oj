package com.cherryoj.server.web.api;

import jakarta.validation.ConstraintViolation;
import java.util.Locale;
import org.springframework.context.MessageSourceResolvable;
import org.springframework.validation.FieldError;

/** 只返回字段、稳定错误码和安全文案，不把被拒绝的原值（例如密码）带出请求。 */
public record FieldViolation(String path, String code, String message) {
    public static FieldViolation from(MessageSourceResolvable error, String parameter) {
        String path = error instanceof FieldError field ? field.getField() : parameter;
        String[] codes = error.getCodes();
        String code = normalizeViolationCode(codes == null || codes.length == 0 ? null : codes[codes.length - 1]);
        return new FieldViolation(path == null || path.isBlank() ? "$" : path, code, violationMessage(code));
    }

    public static FieldViolation from(ConstraintViolation<?> violation) {
        String code = constraintViolationCode(violation);
        return new FieldViolation(constraintViolationPath(violation), code, violationMessage(code));
    }

    private static String normalizeViolationCode(String code) {
        if (code == null || code.isBlank()) {
            return "INVALID";
        }
        String normalized = code.replaceAll("([a-z0-9])([A-Z])", "$1_$2")
                .replaceAll("[^A-Za-z0-9]+", "_")
                .replaceAll("^_+|_+$", "")
                .toUpperCase(Locale.ROOT);
        return normalized.isEmpty() || normalized.length() > 64 ? "INVALID" : normalized;
    }

    private static String constraintViolationCode(ConstraintViolation<?> violation) {
        if (violation.getConstraintDescriptor() == null
                || violation.getConstraintDescriptor().getAnnotation() == null) {
            return "INVALID";
        }
        return normalizeViolationCode(violation
                .getConstraintDescriptor()
                .getAnnotation()
                .annotationType()
                .getSimpleName());
    }

    private static String constraintViolationPath(ConstraintViolation<?> violation) {
        String path = violation.getPropertyPath() == null
                ? ""
                : violation.getPropertyPath().toString();
        int separator = path.lastIndexOf('.');
        String field = separator >= 0 ? path.substring(separator + 1) : path;
        return field.isBlank() ? "$" : field;
    }

    private static String violationMessage(String code) {
        return switch (code) {
            case "NOT_BLANK", "NOT_EMPTY", "NOT_NULL" -> "字段不能为空。";
            case "SIZE" -> "字段长度或数量不符合约束。";
            case "MIN", "MAX", "DECIMAL_MIN", "DECIMAL_MAX", "POSITIVE", "NEGATIVE" -> "字段数值不符合约束。";
            case "EMAIL", "PATTERN" -> "字段格式不正确。";
            default -> "字段不符合约束。";
        };
    }
}
