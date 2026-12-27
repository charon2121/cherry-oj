package com.cherryoj.server.web;

import com.cherryoj.server.logging.ServletHttpLoggingFilter;
import com.cherryoj.server.nodes.JudgeNodeModule;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.session.data.redis.config.annotation.web.http.EnableRedisHttpSession;
import org.springframework.session.web.http.CookieSerializer;
import org.springframework.session.web.http.DefaultCookieSerializer;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ComponentScan
@Import(JudgeNodeModule.class)
@EnableRedisHttpSession(redisNamespace = "cherry:server:sessions")
public class BrowserModule {
    @Bean
    ServletHttpLoggingFilter servletHttpLoggingFilter() {
        return new ServletHttpLoggingFilter();
    }

    @Bean
    CookieSerializer sessionCookie(@Value("${server.servlet.session.cookie.secure}") boolean secure) {
        var cookies = new DefaultCookieSerializer();
        cookies.setCookieName("CHERRY_SESSION");
        cookies.setCookiePath("/api");
        cookies.setSameSite("Lax");
        cookies.setUseHttpOnlyCookie(true);
        cookies.setUseSecureCookie(secure);
        return cookies;
    }

    @Bean
    WebMvcConfigurer adminRequests(BrowserSessions sessions) {
        return new WebMvcConfigurer() {
            @Override
            public void addInterceptors(InterceptorRegistry registry) {
                registry.addInterceptor(sessions).addPathPatterns("/api/admin/**");
            }
        };
    }

    @Bean
    SecurityFilterChain browserSecurity(
            HttpSecurity http, JsonMapper json, @Value("${cherry.browser.origin}") String origin) throws Exception {
        var tokens = new HttpSessionCsrfTokenRepository();
        tokens.setHeaderName("X-CSRF-Token");
        return http.csrf(csrf -> csrf.csrfTokenRepository(tokens).csrfTokenRequestHandler(new HeaderCsrfHandler()))
                .cors(cors -> cors.configurationSource(corsSource(origin)))
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .exceptionHandling(errors -> errors.authenticationEntryPoint(
                                (request, response, denied) -> forbidden(request, response, json, false))
                        .accessDeniedHandler((request, response, denied) ->
                                forbidden(request, response, json, denied instanceof CsrfException)))
                .authorizeHttpRequests(routes -> routes.requestMatchers(
                                "/api/auth/csrf",
                                "/api/auth/session",
                                "/api/auth/login",
                                "/api/auth/logout",
                                "/api/auth/password/change",
                                "/api/languages",
                                "/api/admin/agent/**",
                                "/api/admin/files/*",
                                "/api/admin/judging/judge-nodes",
                                "/api/custom-runs",
                                "/api/submissions",
                                "/api/submissions/*",
                                "/api/submissions/*/source",
                                "/api/submission-requests/*",
                                "/api/problems",
                                "/api/problems/*",
                                "/api/problems/*/languages",
                                "/api/admin/problems",
                                "/api/admin/problems/**",
                                "/api/admin/languages",
                                "/api/admin/languages/*",
                                "/api/admin/users",
                                "/api/admin/users/*/status",
                                "/api/admin/users/*/password-reset",
                                "/actuator/health",
                                "/actuator/health/**",
                                "/actuator/info")
                        .permitAll()
                        .anyRequest()
                        .denyAll())
                .build();
    }

    private void forbidden(HttpServletRequest request, HttpServletResponse response, JsonMapper json, boolean csrf)
            throws IOException {
        var problem = BrowserErrors.forbidden(request, csrf);
        response.setStatus(problem.getStatus());
        response.setContentType("application/problem+json");
        response.getOutputStream().write(json.writeValueAsBytes(problem));
    }

    private CorsConfigurationSource corsSource(String origin) {
        if (origin.isBlank() || origin.contains("*"))
            throw new IllegalArgumentException("An exact browser origin is required");
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(List.of(origin));
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of(
                "Content-Type",
                "X-CSRF-Token",
                "X-Request-Id",
                "Idempotency-Key",
                "X-Expected-User-Id",
                TestDataHeaders.BASE,
                TestDataHeaders.REUSE));
        cors.setExposedHeaders(List.of("X-Request-Id", "Location", "Cache-Control", "Retry-After"));
        cors.setAllowCredentials(true);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        return source;
    }
}
