package com.cherryoj.account;

import com.cherryoj.account.config.AuthProperties;
import com.cherryoj.account.persistence.UserAccountMapper;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
@ComponentScan(basePackageClasses = AccountModule.class)
@MapperScan(basePackageClasses = UserAccountMapper.class)
@EnableConfigurationProperties(AuthProperties.class)
public class AccountModule {}
