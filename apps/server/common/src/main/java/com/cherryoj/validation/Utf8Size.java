package com.cherryoj.validation;

import com.cherryoj.text.Utf8;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** 按解码后的 UTF-8 字节数校验请求字段，不将未配对代理项替换为问号。 */
@Target({ElementType.FIELD, ElementType.PARAMETER, ElementType.METHOD, ElementType.TYPE_USE})
@Retention(RetentionPolicy.RUNTIME)
@Constraint(validatedBy = Utf8Size.Validator.class)
public @interface Utf8Size {
    int max();

    int min() default 0;

    String message() default "文本必须为合法 UTF-8，长度应在 {min} 到 {max} 字节之间";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<Utf8Size, String> {
        private int min;
        private int max;

        @Override
        public void initialize(Utf8Size constraint) {
            min = constraint.min();
            max = constraint.max();
        }

        @Override
        public boolean isValid(String value, ConstraintValidatorContext context) {
            if (value == null) return true;
            long bytes = Utf8.length(value);
            return bytes >= min && bytes <= max;
        }
    }
}
