package app.lunarchant.server;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;

@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
@EnableConfigurationProperties(ServiceProperties.class)
public class LunarchantServerApplication {

  public static void main(String[] args) {
    SpringApplication.run(LunarchantServerApplication.class, args);
  }
}
