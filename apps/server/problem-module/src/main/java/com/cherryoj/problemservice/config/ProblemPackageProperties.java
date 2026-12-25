package com.cherryoj.problemservice.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

@ConfigurationProperties("cherry.problem.package")
public record ProblemPackageProperties(DataSize maxSize) {
    public ProblemPackageProperties {
        if (maxSize == null || maxSize.toBytes() < 1) {
            throw new IllegalArgumentException("Invalid problem package size limit");
        }
    }
}
