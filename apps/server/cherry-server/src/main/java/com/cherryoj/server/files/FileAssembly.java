package com.cherryoj.server.files;

import java.nio.file.Path;
import org.apache.ibatis.annotations.Mapper;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@MapperScan(basePackageClasses = FileMapper.class, annotationClass = Mapper.class)
@Import({PrivateFiles.class, FileExpiry.class, AvatarFiles.class})
public class FileAssembly {
    @Bean
    FileStore fileStore(@Value("${cherry.files.root}") String root) {
        return new LocalFileStore(Path.of(root));
    }
}
