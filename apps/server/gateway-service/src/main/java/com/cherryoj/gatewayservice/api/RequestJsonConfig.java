package com.cherryoj.gatewayservice.api;

import com.cherryoj.gatewayservice.problem.LimitRequests;
import com.cherryoj.gatewayservice.problem.ProblemRequests;
import com.cherryoj.gatewayservice.problem.ProblemServiceProperties;
import com.cherryoj.gatewayservice.trial.CustomRunController;
import com.cherryoj.http.ExecutionJsonLimits;
import java.util.Set;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.ResolvableType;
import org.springframework.http.codec.ServerCodecConfigurer;
import org.springframework.http.codec.json.JacksonJsonDecoder;
import org.springframework.util.MimeType;
import org.springframework.web.reactive.config.WebFluxConfigurer;
import tools.jackson.databind.json.JsonMapper;

/** 源码转义后可能超过默认长度。只给指定请求调整容量，解码仍使用同一个严格配置。 */
@Configuration(proxyBeanMethods = false)
public record RequestJsonConfig(JsonMapper json, ProblemServiceProperties properties) implements WebFluxConfigurer {
    @Override
    public void configureHttpMessageCodecs(ServerCodecConfigurer codecs) {
        register(codecs, ExecutionJsonLimits.PUBLIC_RUN_BYTES, Set.of(CustomRunController.Request.class));
        register(
                codecs,
                properties.maxJsonBytes(),
                Set.of(
                        ProblemRequests.UpdateProblemRequest.class,
                        ProblemRequests.ReplaceProblemLanguagesRequest.class,
                        LimitRequests.CalibrateProblemRequest.class));
    }

    private void register(ServerCodecConfigurer codecs, int bytes, Set<Class<?>> targets) {
        var decoder = new JacksonJsonDecoder(json) {
            @Override
            public boolean canDecode(ResolvableType type, MimeType mime) {
                return targets.contains(type.toClass()) && super.canDecode(type, mime);
            }
        };
        decoder.setMaxInMemorySize(bytes);
        codecs.customCodecs().register(decoder);
    }
}
