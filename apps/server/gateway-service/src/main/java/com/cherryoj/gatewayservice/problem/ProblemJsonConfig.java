package com.cherryoj.gatewayservice.problem;

import org.springframework.context.annotation.Configuration;
import org.springframework.core.ResolvableType;
import org.springframework.http.codec.ServerCodecConfigurer;
import org.springframework.http.codec.json.JacksonJsonDecoder;
import org.springframework.util.MimeType;
import org.springframework.web.reactive.config.WebFluxConfigurer;
import tools.jackson.databind.json.JsonMapper;

/** 管理员保存题面、驱动或标程时，合法源码经 JSON 转义即可超过默认解码上限。 */
@Configuration(proxyBeanMethods = false)
class ProblemJsonConfig implements WebFluxConfigurer {
    private final JsonMapper json;
    private final ProblemServiceProperties properties;

    ProblemJsonConfig(JsonMapper json, ProblemServiceProperties properties) {
        this.json = json;
        this.properties = properties;
    }

    @Override
    public void configureHttpMessageCodecs(ServerCodecConfigurer codecs) {
        var decoder = new JacksonJsonDecoder(json) {
            @Override
            public boolean canDecode(ResolvableType type, MimeType mime) {
                var target = type.toClass();
                return (target == AdminProblemsController.UpdateProblemRequest.class
                                || target == AdminProblemsController.ReplaceProblemLanguagesRequest.class
                                || target == LimitRequests.CalibrateProblemRequest.class)
                        && super.canDecode(type, mime);
            }
        };
        // 仅上述三类请求复用题目服务已配置的 JSON 上限。其他入口仍各自限流、限长。
        decoder.setMaxInMemorySize(properties.maxJsonBytes());
        codecs.customCodecs().register(decoder);
    }
}
