package com.cherryoj.server.nodes;

import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

/** 判题节点凭独立控制令牌注册和心跳，专用鉴权链排在浏览器会话鉴权前。 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "cherry.judging.node", name = "enabled", havingValue = "true")
@EnableConfigurationProperties(JudgeNodeProperties.class)
@Import(JudgeNodeController.class)
public class JudgeNodeModule {
    @Bean
    JudgeNodeRegistry judgeNodeRegistry(
            JudgeNodeRepository nodes,
            JudgeNodeProperties properties,
            Clock clock,
            ObjectMapper json,
            FormalProperties formal) {
        return new JudgeNodeRegistry(nodes, properties.leaseDuration(), clock, json, formal);
    }

    @Bean
    @Order(1)
    SecurityFilterChain nodeSecurity(HttpSecurity http, JudgeNodeProperties properties) throws Exception {
        return http.securityMatcher("/internal/judge-nodes/v1/**")
                .csrf(csrf -> csrf.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .addFilterBefore(
                        new OncePerRequestFilter() {
                            @Override
                            protected void doFilterInternal(
                                    HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                                    throws IOException, ServletException {
                                String header = request.getHeader("Authorization");
                                String token = properties.controlToken();
                                if (token == null
                                        || token.isBlank()
                                        || header == null
                                        || !MessageDigest.isEqual(
                                                ("Bearer " + token).getBytes(StandardCharsets.UTF_8),
                                                header.getBytes(StandardCharsets.UTF_8))) {
                                    response.setStatus(401);
                                    response.setContentType("application/json");
                                    response.getWriter()
                                            .write(
                                                    "{\"code\":\"NODE_UNAUTHORIZED\",\"detail\":\"Node authentication required\"}");
                                    return;
                                }
                                chain.doFilter(request, response);
                            }
                        },
                        UsernamePasswordAuthenticationFilter.class)
                .authorizeHttpRequests(r -> r.anyRequest().permitAll())
                .build();
    }
}
