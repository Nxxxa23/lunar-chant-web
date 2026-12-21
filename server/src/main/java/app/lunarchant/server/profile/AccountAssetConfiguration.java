package app.lunarchant.server.profile;

import app.lunarchant.server.ServiceProperties;
import jakarta.servlet.MultipartConfigElement;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class AccountAssetConfiguration {

  @Bean
  MultipartConfigElement multipartConfigElement(ServiceProperties properties) {
    long limit = properties.assetMaxBytes();
    return new MultipartConfigElement("", limit, limit + 65_536, 0);
  }
}
