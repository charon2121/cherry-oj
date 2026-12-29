package com.cherryoj.server;

import com.cherryoj.account.AccountModule;
import com.cherryoj.json.StrictJson;
import com.cherryoj.server.agent.AgentAssembly;
import com.cherryoj.server.config.PersistenceConfiguration;
import com.cherryoj.server.config.RuntimeSettings;
import com.cherryoj.server.files.FileAssembly;
import com.cherryoj.server.problems.ProblemAssembly;
import com.cherryoj.server.submissions.SubmissionAssembly;
import com.cherryoj.server.web.BrowserModule;
import java.util.Arrays;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;

/** 模块显式装配。离线初始化不会加载浏览器入口。 */
@SpringBootConfiguration
@EnableAutoConfiguration(exclude = UserDetailsServiceAutoConfiguration.class)
@Import({
    RuntimeSettings.class,
    PersistenceConfiguration.class,
    AccountModule.class,
    FileAssembly.class,
    AgentAssembly.class,
    BrowserModule.class,
    SubmissionAssembly.class,
    ProblemAssembly.class
})
public class CherryServer {
    @Bean
    JsonMapperBuilderCustomizer strictJson() {
        return StrictJson::configure;
    }

    public static void main(String[] args) {
        var app = new SpringApplication(CherryServer.class);
        if (Arrays.asList(args).contains("--cherry.auth.mode=bootstrap")) {
            app.setWebApplicationType(WebApplicationType.NONE);
            try (var context = app.run(args)) {
                SpringApplication.exit(context);
            }
            return;
        }
        app.run(args);
    }
}
