package com.cherryoj.judgingservice;

import com.cherryoj.http.StrictJson;
import com.cherryoj.persistence.PersistenceConfiguration;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Import;

@SpringBootApplication
@Import({PersistenceConfiguration.class, StrictJson.class})
@ConfigurationPropertiesScan
public class JudgingServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(JudgingServiceApplication.class, args);
    }
}
