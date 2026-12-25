package com.cherryoj.problem;

import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.problem.config.ProblemPackageProperties;
import com.cherryoj.problem.config.TestDataStorageProperties;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.storage.FileTestDataStore;
import org.apache.ibatis.annotations.Mapper;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
@ComponentScan(basePackageClasses = {AdminProblemService.class, FileTestDataStore.class})
@MapperScan(basePackageClasses = AdminProblemMapper.class, annotationClass = Mapper.class)
@EnableConfigurationProperties({ProblemPackageProperties.class, TestDataStorageProperties.class})
public class ProblemModule {}
