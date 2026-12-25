# 后端构建与数据库迁移

在`server/`使用`Java 17`和仓库的`Maven Wrapper`。

```powershell
.\mvnw.cmd clean verify
.\mvnw.cmd spotless:check
.\mvnw.cmd compile spotbugs:check
```

`clean verify`已包含格式检查、静态检查和使用嵌入式测试数据库的用例。修改Java文件后可运行`.\mvnw.cmd spotless:apply`格式化。

## Windows集成认证

部署时从服务环境读取`SPRING_DATASOURCE_URL`、`APP_INTERNAL_TOKEN`、`APP_CREDENTIAL_KEY`和`APP_CREDENTIAL_KEY_VERSION`。`APP_INTERNAL_TOKEN`与Next.js服务端使用同一值。`APP_CREDENTIAL_KEY`是一个经标准Base64编码的32字节随机密钥，`APP_CREDENTIAL_KEY_VERSION`为正整数，默认`1`。服务重启和同一部署的各实例需使用同一密钥及版本，已有凭据才能继续读取。新会话的有效期由`APP_SESSION_TTL`设置，默认`30d`。账号切换和授权已有会话沿用该会话的到期时间。

数据库连接串按架构文档第4.2节配置。实际实例或端口有差异时，在连接地址中指定。

在Next.js和Spring Boot的进程环境中将`APP_ASSET_MAX_BYTES`设为同一字节数，默认`10485760`（10 MiB）。两端允许multipart请求体额外占用`65536`字节，IIS的`maxAllowedContentLength`也设为文件上限加`65536`，默认`10551296`。

```powershell
$env:SPRING_DATASOURCE_URL = 'jdbc:sqlserver://iZxdn0dq4fk47tZ;databaseName=MyControlDatabase;integratedSecurity=true;authenticationScheme=NativeAuthentication;encrypt=true;trustServerCertificate=true'
```

将版本和JVM位数与驱动匹配的`mssql-jdbc_auth-<version>-<arch>.dll`放在服务可读的目录。当前驱动由Spring Boot管理，可用`.\mvnw.cmd dependency:tree "-Dincludes=com.microsoft.sqlserver:mssql-jdbc"`核对版本。分别在迁移身份和运行身份下用`SELECT SUSER_SNAME(), DB_NAME()`核对登录名及数据库。

使用具有DDL权限的独立Windows身份运行迁移。Flyway创建`lunarchant`架构及迁移记录表，并按顺序执行`src/main/resources/db/migration/`中的脚本。

```powershell
$env:MAVEN_OPTS = '-Djava.library.path=C:\LunarChant\native'
.\mvnw.cmd -Pdb-migration flyway:migrate
.\mvnw.cmd -Pdb-migration flyway:validate
```

用仅具备应用所需读写权限的Windows服务身份启动后端。后端监听`127.0.0.1:8080`，迁移由上面的命令执行。

```powershell
java '-Djava.library.path=C:\LunarChant\native' -jar target/lunarchant-server-0.0.1-SNAPSHOT.jar
```

通过`GET /internal/v1/health`检查应用身份能否执行数据库查询。带有效内部令牌且查询成功时返回`200`与`{"status":"UP"}`，数据库不可用时返回`503 SERVICE_UNAVAILABLE`，无效或缺少内部令牌返回`401 INTERNAL_UNAUTHORIZED`。服务回传符合`[A-Za-z0-9][A-Za-z0-9._-]{0,127}`的`X-Request-Id`以关联Next.js日志，缺失或格式有误时生成UUID。

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8080/internal/v1/health' -Headers @{ Authorization = "Bearer $env:APP_INTERNAL_TOKEN"; 'X-Request-Id' = 'server-health-check' }
```

## 首份迁移验收

在默认排序规则不区分大小写的隔离SQL Server测试库里执行迁移，再用具备测试库读写权限的身份运行下面的用例。用例检查平台账号和曲目键的唯一性，验证两个只差字母大小写的公开曲目ID可以共存，最后回滚测试行。

```powershell
sqlcmd -S '<测试实例或主机,端口>' -d '<隔离测试库名>' -E -C -b -f 65001 -i src/test/resources/sql/a01-baseline.sql
```

## A11 账号与个人数据验收

默认的`clean verify`使用嵌入式数据库。要验证原生SQL Server的排序规则、迁移、账号隔离、快照和历史，先由测试库管理员在隔离实例创建`lunarchant_a11_test`。使用不区分大小写的库排序规则，例如`Latin1_General_100_CI_AS`，专用测试身份应可以在该库内进行迁移和读写。

在`server/`设置`SQL_INTEGRATION_JDBC_URL`和测试库的登录方式。命名参数`databaseName=lunarchant_a11_test`放在地址之后。使用SQL登录时通过`SQL_INTEGRATION_USER`和`SQL_INTEGRATION_PASSWORD`传入测试库凭据；使用Windows集成认证时在连接串加`integratedSecurity=true;authenticationScheme=NativeAuthentication`，并让两个Java进程都能通过`PATH`加载匹配的JDBC DLL。

```powershell
$env:SQL_INTEGRATION_JDBC_URL = 'jdbc:sqlserver://127.0.0.1:14339;databaseName=lunarchant_a11_test;encrypt=true;trustServerCertificate=true'
$env:SPRING_DATASOURCE_URL = $env:SQL_INTEGRATION_JDBC_URL
# 用SQL登录时，让Flyway沿用同一组测试库凭据。
$env:FLYWAY_USER = $env:SQL_INTEGRATION_USER
$env:FLYWAY_PASSWORD = $env:SQL_INTEGRATION_PASSWORD
.\mvnw.cmd -Pdb-migration flyway:migrate flyway:validate
.\mvnw.cmd -Psql-integration verify
```

`sql-integration`的Failsafe用例只读取`SQL_INTEGRATION_*`指定的连接，在匹配的库中核对Flyway `V1`至`V6`。用例先注册本站用户，再用平台确认接口绑定酷狗合成账号，核对两个浏览器共享数据及不同账号间的访问限制。测试结束回滚这些行。单独执行原生用例可用`-Dit.test=SqlServerAccountIT`。

验证旧数据接续时，创建隔离库`lunarchant_v6_upgrade`，以`-Dflyway.target=5`运行`flyway:migrate`，再执行[升级测试数据脚本](src/test/resources/sql/v6-upgrade-fixture.sql)。移去版本参数后运行`flyway:migrate flyway:validate`及`-Psql-integration verify`。原生用例会核对旧会话失效，以及绑定同一平台用户ID后，原音乐账号ID、历史、歌单、非零播放进度和素材仍可读取。

启动真实Web联测时，先完成数据库迁移，再按上文启动Spring Boot并检查内部健康，最后配置Next.js的`APP_INTERNAL_BASE_URL`、同一`APP_INTERNAL_TOKEN`、`APP_PUBLIC_ORIGIN`及平台适配环境后启动Next.js。两个进程使用相同的素材上限。平台授权账号与实际媒体由验收环境提供；浏览器测试入口和验收矩阵见[Web A线测试说明](../web/tests/a/README.md)。
